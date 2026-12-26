package com.toolverse.app;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Native APK self-updater: downloads a release APK to app cache and
 * launches the Android package installer via FileProvider.
 */
@CapacitorPlugin(name = "ToolverseUpdater")
public class AppUpdaterPlugin extends Plugin {

  @PluginMethod
  public void getInstallInfo(PluginCall call) {
    try {
      Context ctx = getContext();
      PackageManager pm = ctx.getPackageManager();
      PackageInfo info = pm.getPackageInfo(ctx.getPackageName(), 0);
      long versionCode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
          ? info.getLongVersionCode()
          : info.versionCode;

      JSObject ret = new JSObject();
      ret.put("versionName", info.versionName != null ? info.versionName : "0.1.0");
      ret.put("versionCode", versionCode);
      ret.put("lastUpdateTime", info.lastUpdateTime);
      call.resolve(ret);
    } catch (Exception e) {
      call.reject("Failed to read install info: " + e.getMessage());
    }
  }

  @PluginMethod
  public void downloadAndInstallApk(PluginCall call) {
    String apkUrl = call.getString("url");
    if (apkUrl == null || apkUrl.trim().isEmpty()) {
      call.reject("Missing APK download URL");
      return;
    }

    Context ctx = getContext();
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
      Intent permIntent = new Intent(
          Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
          Uri.parse("package:" + ctx.getPackageName())
      );
      permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      ctx.startActivity(permIntent);

      JSObject ret = new JSObject();
      ret.put("needsPermission", true);
      call.resolve(ret);
      return;
    }

    new Thread(() -> {
      HttpURLConnection conn = null;
      try {
        File outFile = new File(ctx.getCacheDir(), "toolverse-update.apk");
        if (outFile.exists()) {
          //noinspection ResultOfMethodCallIgnored
          outFile.delete();
        }

        URL url = new URL(apkUrl);
        conn = (HttpURLConnection) url.openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(15000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("User-Agent", "Toolverse-Android-Updater/1.0");
        conn.connect();

        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
          call.reject("Download failed with HTTP " + code);
          return;
        }

        long totalBytes = conn.getContentLengthLong();
        long downloadedBytes = 0;
        int lastPct = -1;

        try (InputStream in = conn.getInputStream();
             FileOutputStream out = new FileOutputStream(outFile)) {
          byte[] buf = new byte[16384];
          int read;
          while ((read = in.read(buf)) != -1) {
            out.write(buf, 0, read);
            downloadedBytes += read;
            if (totalBytes > 0) {
              int pct = (int) Math.min(100, (downloadedBytes * 100) / totalBytes);
              if (pct != lastPct) {
                lastPct = pct;
                JSObject prog = new JSObject();
                prog.put("progress", pct);
                prog.put("downloadedBytes", downloadedBytes);
                prog.put("totalBytes", totalBytes);
                notifyListeners("downloadProgress", prog);
              }
            }
          }
          out.flush();
        }

        Uri apkUri = FileProvider.getUriForFile(
            ctx,
            ctx.getPackageName() + ".fileprovider",
            outFile
        );

        Intent installIntent = new Intent(Intent.ACTION_VIEW);
        installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(installIntent);

        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
      } catch (Exception e) {
        call.reject("Update failed: " + e.getMessage());
      } finally {
        if (conn != null) conn.disconnect();
      }
    }).start();
  }
}
