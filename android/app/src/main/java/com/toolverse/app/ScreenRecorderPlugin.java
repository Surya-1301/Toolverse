package com.toolverse.app;

import android.Manifest;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.media.projection.MediaProjectionManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;

import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(
    name = "ToolverseScreenRecorder",
    permissions = {
        @Permission(
            alias = "microphone",
            strings = { Manifest.permission.RECORD_AUDIO }
        )
    }
)
public class ScreenRecorderPlugin extends Plugin {

    private boolean pendingIncludeMic = false;

    @Override
    public void load() {
        super.load();
        ScreenRecorderService.setListener(new ScreenRecorderService.Listener() {
            @Override
            public void onStarted(long startedAtMs) {
                JSObject data = new JSObject();
                data.put("startedAtMs", startedAtMs);
                notifyListeners("recordingStarted", data);
            }

            @Override
            public void onStopped(ScreenRecorderService.RecordingInfo info) {
                notifyListeners("recordingStopped", recordingToJS(info));
            }

            @Override
            public void onError(String message) {
                JSObject data = new JSObject();
                data.put("message", message);
                notifyListeners("recordingError", data);
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        ScreenRecorderService.setListener(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        boolean recording = ScreenRecorderService.isRecording();
        long startedAt = ScreenRecorderService.getStartedAtMs();
        long elapsedMs = (recording && startedAt > 0) ? Math.max(0L, System.currentTimeMillis() - startedAt) : 0L;

        JSObject ret = new JSObject();
        ret.put("recording", recording);
        ret.put("startedAtMs", startedAt);
        ret.put("elapsedMs", elapsedMs);

        ScreenRecorderService.RecordingInfo last = ScreenRecorderService.getLastRecording();
        if (last != null) {
            ret.put("lastRecording", recordingToJS(last));
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void startRecording(PluginCall call) {
        if (ScreenRecorderService.isRecording()) {
            JSObject ret = new JSObject();
            ret.put("started", true);
            ret.put("startedAtMs", ScreenRecorderService.getStartedAtMs());
            call.resolve(ret);
            return;
        }

        boolean includeMic = call.getBoolean("includeMic", true);
        pendingIncludeMic = includeMic;

        if (includeMic && getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "handleMicPermissionResult");
            return;
        }

        launchScreenCapturePrompt(call);
    }

    @PermissionCallback
    private void handleMicPermissionResult(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            // Proceed without microphone rather than blocking screen recording
            pendingIncludeMic = false;
        }
        launchScreenCapturePrompt(call);
    }

    private void launchScreenCapturePrompt(PluginCall call) {
        try {
            MediaProjectionManager manager =
                (MediaProjectionManager) getContext().getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (manager == null) {
                call.reject("Screen recording is not available on this device.");
                return;
            }
            Intent captureIntent = manager.createScreenCaptureIntent();
            startActivityForResult(call, captureIntent, "handleScreenCaptureResult");
        } catch (Exception e) {
            call.reject("Could not request screen capture permission: " + e.getMessage());
        }
    }

    @ActivityCallback
    private void handleScreenCaptureResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("Screen sharing was cancelled.");
            return;
        }

        try {
            Intent serviceIntent = new Intent(getContext(), ScreenRecorderService.class);
            serviceIntent.setAction(ScreenRecorderService.ACTION_START);
            serviceIntent.putExtra(ScreenRecorderService.EXTRA_RESULT_CODE, result.getResultCode());
            serviceIntent.putExtra(ScreenRecorderService.EXTRA_RESULT_DATA, result.getData());
            serviceIntent.putExtra(ScreenRecorderService.EXTRA_INCLUDE_MIC, pendingIncludeMic);

            ContextCompat.startForegroundService(getContext(), serviceIntent);

            JSObject ret = new JSObject();
            ret.put("started", true);
            ret.put("micIncluded", pendingIncludeMic);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not start screen recording service: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stopRecording(PluginCall call) {
        if (!ScreenRecorderService.isRecording()) {
            JSObject ret = new JSObject();
            ret.put("stopped", true);
            ScreenRecorderService.RecordingInfo last = ScreenRecorderService.getLastRecording();
            if (last != null) {
                ret.put("recording", recordingToJS(last));
            }
            call.resolve(ret);
            return;
        }

        try {
            Intent stopIntent = new Intent(getContext(), ScreenRecorderService.class);
            stopIntent.setAction(ScreenRecorderService.ACTION_STOP);
            getContext().startService(stopIntent);

            JSObject ret = new JSObject();
            ret.put("stopping", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Could not stop screen recording: " + e.getMessage());
        }
    }

    @PluginMethod
    public void saveRecordingToDownloads(PluginCall call) {
        String path = call.getString("path");
        String filename = call.getString("filename", "toolverse-screen-" + System.currentTimeMillis() + ".mp4");
        if (path == null || path.isEmpty()) {
            call.reject("Missing recording file path.");
            return;
        }

        File sourceFile = new File(path);
        if (!sourceFile.exists() || sourceFile.length() == 0) {
            call.reject("Recording file not found.");
            return;
        }

        String safeName = filename.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (safeName.isEmpty()) {
            safeName = "toolverse-screen-" + System.currentTimeMillis() + ".mp4";
        }
        final String finalFilename = safeName;
        final String mimeType = "video/mp4";
        final Context ctx = getContext().getApplicationContext();

        new Thread(() -> {
            Uri fileUri = null;
            String absolutePath = null;
            try (InputStream is = new FileInputStream(sourceFile)) {
                OutputStream os;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    ContentValues values = new ContentValues();
                    values.put(MediaStore.MediaColumns.DISPLAY_NAME, finalFilename);
                    values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
                    values.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                    fileUri = ctx.getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                    if (fileUri == null) {
                        throw new Exception("Could not allocate file in Downloads.");
                    }
                    os = ctx.getContentResolver().openOutputStream(fileUri);
                } else {
                    File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                    if (!dir.exists()) dir.mkdirs();
                    File destFile = new File(dir, finalFilename);
                    os = new FileOutputStream(destFile);
                    absolutePath = destFile.getAbsolutePath();
                    ctx.sendBroadcast(new Intent(Intent.ACTION_MEDIA_SCANNER_SCAN_FILE, Uri.fromFile(destFile)));
                    try {
                        fileUri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", destFile);
                    } catch (Exception ex) {
                        fileUri = Uri.fromFile(destFile);
                    }
                }

                if (os == null) {
                    throw new Exception("Could not open Downloads output stream.");
                }

                try (OutputStream out = os) {
                    byte[] buffer = new byte[65536];
                    int read;
                    while ((read = is.read(buffer)) != -1) {
                        out.write(buffer, 0, read);
                    }
                    out.flush();
                }

                MainActivity.createNotificationChannel(ctx);
                NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
                MainActivity.showDownloadCompleteNotification(
                    ctx,
                    nm,
                    (int) (System.currentTimeMillis() & 0xfffffff),
                    fileUri,
                    absolutePath,
                    finalFilename,
                    mimeType
                );

                JSObject ret = new JSObject();
                ret.put("saved", true);
                ret.put("filename", finalFilename);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("Could not save recording to Downloads: " + e.getMessage());
            }
        }).start();
    }

    @PluginMethod
    public void clearRecording(PluginCall call) {
        ScreenRecorderService.RecordingInfo last = ScreenRecorderService.getLastRecording();
        if (last != null && last.path != null) {
            File f = new File(last.path);
            if (f.exists()) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
        ScreenRecorderService.clearLastRecording();
        JSObject ret = new JSObject();
        ret.put("cleared", true);
        call.resolve(ret);
    }

    private static JSObject recordingToJS(ScreenRecorderService.RecordingInfo info) {
        JSObject obj = new JSObject();
        obj.put("path", info.path);
        obj.put("filename", info.filename);
        obj.put("mimeType", info.mimeType);
        obj.put("durationMs", info.durationMs);
        obj.put("size", info.size);
        return obj;
    }
}
