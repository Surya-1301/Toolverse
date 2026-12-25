package com.toolverse.app;

import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Native LAN HTTP/TCP file receive server for LocalSend-speed transfers
 * between devices on the same Wi-Fi network without WebRTC DTLS/SCTP overhead.
 */
@CapacitorPlugin(name = "ToolverseLanTransfer")
public class LanTransferPlugin extends Plugin {

  private static final int SOCKET_BUFFER_BYTES = 512 * 1024;
  private static final int IO_CHUNK_BYTES = 256 * 1024;

  private ServerSocket serverSocket;
  private Thread acceptThread;
  private final AtomicBoolean serverActive = new AtomicBoolean(false);
  private final AtomicBoolean transferCompleted = new AtomicBoolean(false);
  private String expectedToken = "";
  private String expectedFileName = "toolverse-file";
  private long expectedFileSize = 0;
  private String expectedMimeType = "application/octet-stream";

  @PluginMethod
  public void startReceiveServer(PluginCall call) {
    String rawName = call.getString("fileName", "toolverse-file");
    long fileSize = call.getLong("fileSize", 0L);
    String mimeType = call.getString("mimeType", "application/octet-stream");

    String ip = findLanIpv4Address();
    if (ip == null || ip.isEmpty()) {
      call.reject("No local Wi-Fi/LAN IPv4 address available");
      return;
    }

    stopInternal();

    expectedFileName = sanitizeFilename(rawName);
    expectedFileSize = Math.max(0L, fileSize);
    expectedMimeType = (mimeType != null && !mimeType.isEmpty()) ? mimeType : "application/octet-stream";
    expectedToken = generateToken();
    transferCompleted.set(false);

    try {
      ServerSocket ss = new ServerSocket(0);
      ss.setReuseAddress(true);
      serverSocket = ss;
      serverActive.set(true);
      int port = ss.getLocalPort();

      acceptThread = new Thread(() -> runAcceptLoop(ss), "ToolverseLanServer");
      acceptThread.start();

      JSObject ret = new JSObject();
      ret.put("ip", ip);
      ret.put("port", port);
      ret.put("token", expectedToken);
      ret.put("url", "http://" + ip + ":" + port + "/upload");
      call.resolve(ret);
    } catch (IOException e) {
      stopInternal();
      call.reject("Failed to start LAN server: " + e.getMessage());
    }
  }

  @PluginMethod
  public void stopReceiveServer(PluginCall call) {
    stopInternal();
    JSObject ret = new JSObject();
    ret.put("stopped", true);
    call.resolve(ret);
  }

  @Override
  protected void handleOnDestroy() {
    stopInternal();
    super.handleOnDestroy();
  }

  private void stopInternal() {
    serverActive.set(false);
    ServerSocket ss = serverSocket;
    serverSocket = null;
    if (ss != null) {
      try {
        ss.close();
      } catch (IOException ignored) {}
    }
  }

  private void runAcceptLoop(ServerSocket ss) {
    while (serverActive.get() && !ss.isClosed()) {
      try {
        Socket client = ss.accept();
        new Thread(() -> handleClient(client), "ToolverseLanClient").start();
      } catch (IOException e) {
        if (serverActive.get()) {
          emitError("LAN server accept error: " + e.getMessage());
        }
        break;
      }
    }
  }

  private void handleClient(Socket client) {
    try {
      client.setTcpNoDelay(true);
      client.setReceiveBufferSize(SOCKET_BUFFER_BYTES);
      client.setSoTimeout(30_000);

      InputStream in = client.getInputStream();
      OutputStream out = client.getOutputStream();

      HeaderReadResult headerResult = readHttpHeaders(in);
      if (headerResult == null) {
        sendHttpResponse(out, 400, "Bad Request");
        return;
      }

      if ("OPTIONS".equalsIgnoreCase(headerResult.method)) {
        sendCorsPreflight(out);
        return;
      }

      if (!"POST".equalsIgnoreCase(headerResult.method) || !headerResult.path.startsWith("/upload")) {
        sendHttpResponse(out, 404, "Not Found");
        return;
      }

      String token = headerResult.headers.get("x-lan-token");
      if (token == null || !token.equals(expectedToken)) {
        sendHttpResponse(out, 401, "Unauthorized");
        return;
      }

      long contentLength = -1;
      String clStr = headerResult.headers.get("content-length");
      if (clStr != null) {
        try {
          contentLength = Long.parseLong(clStr.trim());
        } catch (NumberFormatException ignored) {}
      }
      long totalBytes = contentLength > 0 ? contentLength : expectedFileSize;

      String headerName = headerResult.headers.get("x-file-name");
      String finalFileName = expectedFileName;
      if (headerName != null && !headerName.trim().isEmpty()) {
        try {
          finalFileName = sanitizeFilename(URLDecoder.decode(headerName.trim(), "UTF-8"));
        } catch (Exception ignored) {
          finalFileName = sanitizeFilename(headerName.trim());
        }
      }

      // Stream directly to public Downloads
      Context ctx = getContext();
      Uri fileUri = null;
      String absoluteFilePath = null;
      OutputStream fileOut = null;
      long bytesReceived = 0;

      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          ContentValues values = new ContentValues();
          values.put(MediaStore.MediaColumns.DISPLAY_NAME, finalFileName);
          values.put(MediaStore.MediaColumns.MIME_TYPE, expectedMimeType);
          values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
          fileUri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
          if (fileUri == null) {
            throw new IOException("Could not create file in MediaStore Downloads");
          }
          fileOut = ctx.getContentResolver().openOutputStream(fileUri);
        } else {
          File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
          if (!dir.exists()) dir.mkdirs();
          File outFile = new File(dir, finalFileName);
          fileOut = new FileOutputStream(outFile);
          absoluteFilePath = outFile.getAbsolutePath();
          ctx.sendBroadcast(new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE, Uri.fromFile(outFile)));
          try {
            fileUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", outFile);
          } catch (Exception ex) {
            fileUri = Uri.fromFile(outFile);
          }
        }

        if (fileOut == null) {
          throw new IOException("Could not open Downloads output stream");
        }

        // Write any body bytes that arrived in the same TCP packet as headers
        if (headerResult.initialBodyBytes.length > 0) {
          int toWrite = headerResult.initialBodyBytes.length;
          if (contentLength >= 0 && toWrite > contentLength) {
            toWrite = (int) contentLength;
          }
          fileOut.write(headerResult.initialBodyBytes, 0, toWrite);
          bytesReceived += toWrite;
        }

        byte[] buf = new byte[IO_CHUNK_BYTES];
        long lastEmit = System.currentTimeMillis();

        while (contentLength < 0 || bytesReceived < contentLength) {
          int maxRead = buf.length;
          if (contentLength >= 0) {
            long remaining = contentLength - bytesReceived;
            if (remaining < maxRead) maxRead = (int) remaining;
          }
          int n = in.read(buf, 0, maxRead);
          if (n == -1) break;
          fileOut.write(buf, 0, n);
          bytesReceived += n;

          long now = System.currentTimeMillis();
          if (now - lastEmit >= 200) {
            lastEmit = now;
            emitProgress(bytesReceived, totalBytes);
          }
        }

        if (contentLength > 0 && bytesReceived < contentLength) {
          throw new IOException("Incomplete LAN transfer (" + bytesReceived + "/" + contentLength + ")");
        }

        fileOut.flush();
        fileOut.close();
        fileOut = null;

        transferCompleted.set(true);
        emitProgress(bytesReceived, totalBytes > 0 ? totalBytes : bytesReceived);
        sendHttpResponse(out, 200, "OK");

        try {
          MainActivity.createNotificationChannel(ctx);
          NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
          MainActivity.showDownloadCompleteNotification(
            ctx,
            nm,
            (int) (System.currentTimeMillis() & 0x7fffffff),
            fileUri,
            absoluteFilePath,
            finalFileName,
            expectedMimeType
          );
        } catch (Exception ignored) {}

        JSObject done = new JSObject();
        done.put("fileName", finalFileName);
        done.put("bytesReceived", bytesReceived);
        done.put("path", finalFileName);
        notifyListeners("lanComplete", done);

        stopInternal();
      } catch (Exception e) {
        if (fileOut != null) {
          try {
            fileOut.close();
          } catch (Exception ignored) {}
        }
        if (fileUri != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
          try {
            ctx.getContentResolver().delete(fileUri, null, null);
          } catch (Exception ignored) {}
        } else if (absoluteFilePath != null) {
          try {
            new File(absoluteFilePath).delete();
          } catch (Exception ignored) {}
        }
        try {
          sendHttpResponse(out, 500, "Transfer Failed");
        } catch (Exception ignored) {}
        emitError(e.getMessage() != null ? e.getMessage() : "LAN transfer failed");
      }
    } catch (Exception e) {
      if (serverActive.get() && !transferCompleted.get()) {
        emitError(e.getMessage() != null ? e.getMessage() : "LAN connection error");
      }
    } finally {
      try {
        client.close();
      } catch (IOException ignored) {}
    }
  }

  private void emitProgress(long bytesReceived, long totalBytes) {
    JSObject data = new JSObject();
    data.put("bytesReceived", bytesReceived);
    data.put("totalBytes", totalBytes);
    notifyListeners("lanProgress", data);
  }

  private void emitError(String message) {
    JSObject data = new JSObject();
    data.put("message", message);
    notifyListeners("lanError", data);
  }

  private static class HeaderReadResult {
    String method;
    String path;
    Map<String, String> headers;
    byte[] initialBodyBytes;
  }

  private static HeaderReadResult readHttpHeaders(InputStream in) throws IOException {
    ByteArrayOutputStream headerBuf = new ByteArrayOutputStream(2048);
    byte[] tmp = new byte[4096];
    int headerEndIndex = -1;

    while (headerBuf.size() < 32768) {
      int n = in.read(tmp);
      if (n == -1) break;
      headerBuf.write(tmp, 0, n);
      byte[] current = headerBuf.toByteArray();
      headerEndIndex = findHeaderEnd(current);
      if (headerEndIndex != -1) {
        String headerText = new String(current, 0, headerEndIndex, StandardCharsets.ISO_8859_1);
        String[] lines = headerText.split("\r\n");
        if (lines.length == 0) return null;
        String[] reqParts = lines[0].split(" ");
        if (reqParts.length < 2) return null;

        HeaderReadResult res = new HeaderReadResult();
        res.method = reqParts[0].trim();
        res.path = reqParts[1].trim();
        res.headers = new HashMap<>();
        for (int i = 1; i < lines.length; i++) {
          int colon = lines[i].indexOf(':');
          if (colon > 0) {
            String key = lines[i].substring(0, colon).trim().toLowerCase(Locale.US);
            String val = lines[i].substring(colon + 1).trim();
            res.headers.put(key, val);
          }
        }
        int bodyStart = headerEndIndex + 4;
        int remaining = current.length - bodyStart;
        res.initialBodyBytes = new byte[Math.max(0, remaining)];
        if (remaining > 0) {
          System.arraycopy(current, bodyStart, res.initialBodyBytes, 0, remaining);
        }
        return res;
      }
    }
    return null;
  }

  private static int findHeaderEnd(byte[] data) {
    for (int i = 0; i <= data.length - 4; i++) {
      if (data[i] == '\r' && data[i + 1] == '\n' && data[i + 2] == '\r' && data[i + 3] == '\n') {
        return i;
      }
    }
    return -1;
  }

  private static void sendCorsPreflight(OutputStream out) throws IOException {
    String resp =
      "HTTP/1.1 204 No Content\r\n" +
      "Access-Control-Allow-Origin: *\r\n" +
      "Access-Control-Allow-Methods: POST, OPTIONS\r\n" +
      "Access-Control-Allow-Headers: Content-Type, X-Lan-Token, X-File-Name, X-File-Size\r\n" +
      "Access-Control-Max-Age: 86400\r\n" +
      "Connection: close\r\n\r\n";
    out.write(resp.getBytes(StandardCharsets.US_ASCII));
    out.flush();
  }

  private static void sendHttpResponse(OutputStream out, int status, String body) throws IOException {
    byte[] bodyBytes = body.getBytes(StandardCharsets.UTF_8);
    String reason = status == 200 ? "OK" : status == 401 ? "Unauthorized" : status == 404 ? "Not Found" : status == 400 ? "Bad Request" : "Error";
    String header =
      "HTTP/1.1 " + status + " " + reason + "\r\n" +
      "Access-Control-Allow-Origin: *\r\n" +
      "Content-Type: text/plain; charset=utf-8\r\n" +
      "Content-Length: " + bodyBytes.length + "\r\n" +
      "Connection: close\r\n\r\n";
    out.write(header.getBytes(StandardCharsets.US_ASCII));
    out.write(bodyBytes);
    out.flush();
  }

  private static String findLanIpv4Address() {
    String fallback = null;
    try {
      Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
      if (interfaces == null) return null;
      for (NetworkInterface nif : Collections.list(interfaces)) {
        if (!nif.isUp() || nif.isLoopback() || nif.isVirtual()) continue;
        String name = nif.getName().toLowerCase(Locale.US);
        if (name.startsWith("tun") || name.startsWith("tap") || name.startsWith("ppp") || name.startsWith("rmnet") || name.startsWith("clat") || name.startsWith("v4-")) {
          continue;
        }
        for (InetAddress addr : Collections.list(nif.getInetAddresses())) {
          if (addr instanceof Inet4Address && !addr.isLoopbackAddress() && addr.isSiteLocalAddress()) {
            String host = addr.getHostAddress();
            if (name.startsWith("wlan") || name.startsWith("wifi") || name.startsWith("eth") || name.startsWith("ap")) {
              return host;
            }
            if (fallback == null) fallback = host;
          }
        }
      }
    } catch (Exception ignored) {}
    return fallback;
  }

  private static String sanitizeFilename(String raw) {
    if (raw == null || raw.trim().isEmpty()) return "toolverse-file";
    String safe = raw.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
    return safe.isEmpty() ? "toolverse-file" : safe;
  }

  private static String generateToken() {
    byte[] bytes = new byte[16];
    new SecureRandom().nextBytes(bytes);
    StringBuilder sb = new StringBuilder(32);
    for (byte b : bytes) {
      sb.append(String.format(Locale.US, "%02x", b));
    }
    return sb.toString();
  }
}
