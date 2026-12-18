// Local IP forwarding for the Android VpnService. No listening sockets or remote gateway.
package main

import "C"
import (
	"context"
	"errors"
	"io"
	"net"
	"net/netip"
	"os"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unsafe"

	"gvisor.dev/gvisor/pkg/buffer"
	"gvisor.dev/gvisor/pkg/tcpip"
	"gvisor.dev/gvisor/pkg/tcpip/adapters/gonet"
	"gvisor.dev/gvisor/pkg/tcpip/link/channel"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv4"
	"gvisor.dev/gvisor/pkg/tcpip/network/ipv6"
	"gvisor.dev/gvisor/pkg/tcpip/stack"
	"gvisor.dev/gvisor/pkg/tcpip/transport/tcp"
	"gvisor.dev/gvisor/pkg/tcpip/transport/udp"
	"gvisor.dev/gvisor/pkg/waiter"
)

// Only aggregate counts cross JNI. The queue reports partial writes as well as errors.
type countedNIC struct {
	*channel.Endpoint
	dropped atomic.Int64
	peak    atomic.Int64
}

func (nic *countedNIC) WritePackets(pkts stack.PacketBufferList) (int, tcpip.Error) {
	count := pkts.Len()
	n, err := nic.Endpoint.WritePackets(pkts)
	if n < count {
		nic.dropped.Add(int64(count - n))
	}
	depth := int64(nic.NumQueued())
	for old := nic.peak.Load(); depth > old; old = nic.peak.Load() {
		if nic.peak.CompareAndSwap(old, depth) {
			break
		}
	}
	return n, err
}

type engine struct {
	id                              int64
	ctx                             context.Context
	cancel                          context.CancelFunc
	nic                             *countedNIC
	slotFull, dialErrors, truncated atomic.Int64
	stack                           *stack.Stack
	slots                           chan struct{}
}

var active atomic.Pointer[engine]
var seq atomic.Int64
var udpBufPool = sync.Pool{New: func() any { b := make([]byte, 4096); return &b }}

//export Begin
func Begin(mtu C.int) C.longlong {
	if mtu < 1280 || mtu > 1500 {
		return 0
	}
	ctx, cancel := context.WithCancel(context.Background())
	s := stack.New(stack.Options{
		NetworkProtocols:   []stack.NetworkProtocolFactory{ipv4.NewProtocol, ipv6.NewProtocol},
		TransportProtocols: []stack.TransportProtocolFactory{tcp.NewProtocol, udp.NewProtocol},
	})
	e := &engine{id: seq.Add(1), ctx: ctx, cancel: cancel,
		nic: &countedNIC{Endpoint: channel.New(512, uint32(mtu), "")}, stack: s, slots: make(chan struct{}, 2048)}
	if s.CreateNIC(1, e.nic) != nil || s.SetPromiscuousMode(1, true) != nil || s.SetSpoofing(1, true) != nil {
		cancel()
		s.Destroy()
		return 0
	}
	s.SetRouteTable([]tcpip.Route{
		{Destination: netip.MustParsePrefix("0.0.0.0/0"), NIC: 1},
		{Destination: netip.MustParsePrefix("::/0"), NIC: 1},
	})
	s.SetTransportProtocolHandler(tcp.ProtocolNumber, tcp.NewForwarder(s, 0, 128, e.tcp).HandlePacket)
	s.SetTransportProtocolHandler(udp.ProtocolNumber, udp.NewForwarder(s, e.udp).HandlePacket)
	if !active.CompareAndSwap(nil, e) {
		cancel()
		s.Destroy()
		return 0
	}
	return C.longlong(e.id)
}

//export End
func End(id C.longlong) {
	e := active.Load()
	if e != nil && e.id == int64(id) && active.CompareAndSwap(e, nil) {
		e.cancel()
		go e.stack.Destroy()
	}
}

//export Push
func Push(id C.longlong, p unsafe.Pointer, n C.int) {
	e := active.Load()
	if e == nil || e.id != int64(id) || n < 20 || n > C.int(e.nic.MTU()) {
		return
	}
	data := C.GoBytes(p, n)
	proto := ipv4.ProtocolNumber
	if data[0]>>4 == 6 {
		proto = ipv6.ProtocolNumber
	}
	pkt := stack.NewPacketBuffer(stack.PacketBufferOptions{Payload: buffer.MakeWithData(data)})
	e.nic.InjectInbound(proto, pkt)
	pkt.DecRef()
}

//export Pull
func Pull(id C.longlong, p unsafe.Pointer, capacity C.int) C.int {
	e := active.Load()
	if e == nil || e.id != int64(id) {
		return 0
	}
	pkt := e.nic.ReadContext(e.ctx)
	if pkt == nil {
		return 0
	}
	defer pkt.DecRef()
	if pkt.Size() > int(capacity) || pkt.Size() > int(e.nic.MTU()) {
		return -1
	}
	dst := unsafe.Slice((*byte)(p), int(capacity))
	views, skip := pkt.AsViewList()
	n := 0
	for v := views.Front(); v != nil; v = v.Next() {
		part := v.AsSlice()
		if skip >= len(part) {
			skip -= len(part)
			continue
		}
		n += copy(dst[n:], part[skip:])
		skip = 0
	}
	return C.int(n)
}

//export Counters
func Counters(id C.longlong, out *C.longlong) {
	e := active.Load()
	if e == nil || e.id != int64(id) {
		return
	}
	result := unsafe.Slice(out, 6)
	for i, n := range [...]int64{e.slotFull.Load(), e.dialErrors.Load(), e.truncated.Load(),
		e.nic.dropped.Load(), e.nic.peak.Load(), int64(len(e.slots))} {
		result[i] = C.longlong(n)
	}
}

func (e *engine) reserve(dst netip.AddrPort) bool {
	addr := dst.Addr().Unmap()
	if (!addr.IsGlobalUnicast() && !addr.IsLinkLocalUnicast()) || addr.IsLoopback() || dst.Port() == 0 {
		return false
	}
	select {
	case e.slots <- struct{}{}:
		return true
	default:
		e.slotFull.Add(1)
		return false
	}
}

func (e *engine) dial(proto string, dst netip.AddrPort) (net.Conn, error) {
	// The VPN only includes user-selected apps. NetScope itself uses the underlying network.
	d := net.Dialer{Timeout: 12 * time.Second}
	conn, err := d.DialContext(e.ctx, proto, dst.String())
	if err != nil && e.ctx.Err() == nil {
		e.dialErrors.Add(1)
	}
	return conn, err
}

func (e *engine) tcp(r *tcp.ForwarderRequest) {
	dst := r.ID().Local
	if !e.reserve(dst) {
		r.Complete(true)
		return
	}
	defer func() { <-e.slots }()
	conn, err := e.dial("tcp", dst)
	if err != nil {
		r.Complete(true)
		return
	}
	defer conn.Close()
	stop := context.AfterFunc(e.ctx, func() { conn.Close() })
	defer stop()
	var q waiter.Queue
	ep, fail := r.CreateEndpoint(&q)
	r.Complete(fail != nil)
	if fail != nil {
		return
	}
	local := gonet.NewTCPConn(&q, ep)
	closePair := sync.OnceFunc(func() { _ = conn.Close(); _ = local.Close() })
	cancelPair := context.AfterFunc(e.ctx, closePair)
	defer cancelPair()
	defer closePair()
	// Only apply the inactivity budget after one half has finished.
	start := time.Now()
	var last atomic.Int64
	done := make(chan struct{}, 2)
	pump := func(dst net.Conn, src net.Conn, halfClose func() error) {
		defer func() { done <- struct{}{} }()
		if _, err := io.Copy(activityWriter{dst, start, &last}, src); err != nil {
			closePair()
		} else {
			_ = halfClose()
		}
	}
	go pump(conn, local, conn.(*net.TCPConn).CloseWrite)
	go pump(local, conn, local.CloseWrite)
	<-done
	markActivity(&last, time.Since(start).Nanoseconds())
	const grace = 30 * time.Second
	timer := time.NewTimer(grace)
	defer timer.Stop()
	for {
		select {
		case <-done:
			return
		case <-e.ctx.Done():
			closePair()
			<-done
			return
		case <-timer.C:
			left := grace - (time.Since(start) - time.Duration(last.Load()))
			if left <= 0 {
				closePair()
				<-done
				return
			}
			timer.Reset(left)
		}
	}
}

type activityWriter struct {
	io.Writer
	start time.Time
	last  *atomic.Int64
}

func (w activityWriter) Write(b []byte) (int, error) {
	n, err := w.Writer.Write(b)
	if n > 0 {
		markActivity(w.last, time.Since(w.start).Nanoseconds())
	}
	return n, err
}

func (e *engine) udp(r *udp.ForwarderRequest) bool {
	dst := r.ID().Local
	if !e.reserve(dst) {
		return false
	}
	q := new(waiter.Queue)
	ep, fail := r.CreateEndpoint(q)
	if fail != nil {
		<-e.slots
		return false
	}
	local := gonet.NewUDPConn(q, ep)
	go func() {
		defer func() { <-e.slots }()
		defer local.Close()
		conn, err := e.dial("udp", dst)
		if err != nil {
			return
		}
		defer conn.Close()
		closePair := sync.OnceFunc(func() { _ = conn.Close(); _ = local.Close() })
		stop := context.AfterFunc(e.ctx, closePair)
		defer stop()
		start := time.Now()
		var last atomic.Int64
		const idle = 90 * time.Second
		relay := func(out, in net.Conn) {
			defer closePair()
			bp := udpBufPool.Get().(*[]byte)
			defer udpBufPool.Put(bp)
			buf := *bp
			if in.SetReadDeadline(start.Add(idle)) != nil {
				return
			}
			remote, _ := in.(*net.UDPConn)
			for {
				var n, flags int
				var readErr error
				if remote != nil {
					n, _, flags, _, readErr = remote.ReadMsgUDP(buf, nil)
				} else {
					n, readErr = in.Read(buf)
				}
				if errors.Is(readErr, os.ErrDeadlineExceeded) || isTimeout(readErr) {
					until := start.Add(time.Duration(last.Load())).Add(idle)
					if !time.Now().Before(until) || in.SetReadDeadline(until) != nil {
						return
					}
					continue
				}
				if readErr != nil {
					return
				}
				if flags&syscall.MSG_TRUNC != 0 {
					e.truncated.Add(1)
					continue
				}
				markActivity(&last, time.Since(start).Nanoseconds())
				if sent, err := out.Write(buf[:n]); err != nil || sent != n {
					return
				}
			}
		}
		done := make(chan struct{})
		go func() { defer close(done); relay(conn, local) }()
		relay(local, conn)
		<-done
	}()
	return true
}
func isTimeout(err error) bool {
	t, ok := err.(net.Error)
	return ok && t.Timeout()
}
func markActivity(last *atomic.Int64, now int64) {
	for prev := last.Load(); prev < now; prev = last.Load() {
		if last.CompareAndSwap(prev, now) {
			return
		}
	}
}
func main() {}
