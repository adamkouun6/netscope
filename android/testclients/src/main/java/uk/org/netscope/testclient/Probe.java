package uk.org.netscope.testclient;

import android.app.Activity;
import android.os.Bundle;
import android.widget.TextView;
import java.net.HttpURLConnection;
import java.net.URL;

public class Probe extends Activity {
    public void onCreate(Bundle state) {
        super.onCreate(state);
        TextView label = new TextView(this);
        label.setText("Testing...");
        setContentView(label);
        new Thread(() -> {
            if (getIntent().getBooleanExtra("udp", false) && android.os.Build.MODEL.contains("sdk_gphone")) {
                try (java.net.DatagramSocket socket = new java.net.DatagramSocket()) {
                    socket.setSoTimeout(1500);
                    byte[] data = new byte[]{12,34,56,78};
                    socket.connect(java.net.InetAddress.getByName("10.0.2.2"), 18767);
                    socket.send(new java.net.DatagramPacket(data, data.length));
                    byte[] response = new byte[4];
                    socket.receive(new java.net.DatagramPacket(response, response.length));
                    android.util.Log.i("NetScopeCheck", getPackageName()+" udp="+java.util.Arrays.equals(data, response));
                } catch (Exception e) {
                    android.util.Log.i("NetScopeCheck", getPackageName()+" udp="+e.getClass().getSimpleName());
                }
            }
            String result;
            try {
                HttpURLConnection c = (HttpURLConnection) new URL(android.os.Build.FINGERPRINT.contains("generic") || android.os.Build.MODEL.contains("sdk_gphone") ? "http://10.0.2.2:18766/" : "https://example.org/").openConnection();
                c.setConnectTimeout(4000);
                c.setReadTimeout(4000);
                try (java.io.InputStream in = c.getInputStream()) {
                    int n = 0, size;
                    byte[] buf = new byte[8192];
                    while ((size = in.read(buf)) > 0) n += size;
                    result = "bytes=" + n;
                } finally { c.disconnect(); }
            } catch (Exception e) { result = e.getClass().getSimpleName(); }
            String message = getPackageName() + " " + result;
            android.util.Log.i("NetScopeCheck", message);
            runOnUiThread(() -> label.setText(message));
        }).start();
    }
}
