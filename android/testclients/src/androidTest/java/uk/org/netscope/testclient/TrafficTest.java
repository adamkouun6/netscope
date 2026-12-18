package uk.org.netscope.testclient;

import org.junit.Test;
import static org.junit.Assert.assertEquals;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

public class TrafficTest {
    private int download(int bytes) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(
            "https://speed.cloudflare.com/__down?bytes=" + bytes).openConnection();
        c.setUseCaches(false);
        c.setConnectTimeout(10000);
        c.setReadTimeout(15000);
        c.setRequestProperty("Connection", "close");
        c.setRequestProperty("Accept-Encoding", "identity");
        int total = 0;
        try (InputStream in = c.getInputStream()) {
            byte[] buf = new byte[32768];
            int n;
            while ((n = in.read(buf)) > 0) total += n;
        } finally {
            c.disconnect();
        }
        assertEquals(bytes, total);
        return total;
    }

    @Test public void testBaseline() throws Exception { download(16384); }

    @Test public void testSpike() throws Exception {
        for (int i = 0; i < 7; i++) download(4194304);
    }
}
