package com.toolverse.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.hardware.display.DisplayManager;
import android.hardware.display.VirtualDisplay;
import android.media.MediaRecorder;
import android.media.projection.MediaProjection;
import android.media.projection.MediaProjectionManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.WindowManager;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;

import java.io.File;
import java.io.IOException;

public class ScreenRecorderService extends Service {

    public static final String ACTION_START = "com.toolverse.app.ACTION_SCREEN_REC_START";
    public static final String ACTION_STOP = "com.toolverse.app.ACTION_SCREEN_REC_STOP";

    public static final String EXTRA_RESULT_CODE = "resultCode";
    public static final String EXTRA_RESULT_DATA = "resultData";
    public static final String EXTRA_INCLUDE_MIC = "includeMic";

    private static final String CHANNEL_ID = "toolverse_screen_recorder_channel";
    private static final int NOTIFICATION_ID = 41002;

    public static class RecordingInfo {
        public final String path;
        public final String filename;
        public final String mimeType;
        public final long durationMs;
        public final long size;

        public RecordingInfo(String path, String filename, String mimeType, long durationMs, long size) {
            this.path = path;
            this.filename = filename;
            this.mimeType = mimeType;
            this.durationMs = durationMs;
            this.size = size;
        }
    }

    public interface Listener {
        void onStarted(long startedAtMs);
        void onStopped(RecordingInfo info);
        void onError(String message);
    }

    private static volatile boolean sIsRecording = false;
    private static volatile long sStartedAtMs = 0L;
    private static volatile RecordingInfo sLastRecording = null;
    private static volatile Listener sListener = null;

    private MediaProjection mediaProjection;
    private MediaProjection.Callback projectionCallback;
    private VirtualDisplay virtualDisplay;
    private MediaRecorder mediaRecorder;
    private File outputFile;
    private boolean isStopping = false;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    public static boolean isRecording() {
        return sIsRecording;
    }

    public static long getStartedAtMs() {
        return sStartedAtMs;
    }

    public static RecordingInfo getLastRecording() {
        return sLastRecording;
    }

    public static void clearLastRecording() {
        sLastRecording = null;
    }

    public static void setListener(@Nullable Listener listener) {
        sListener = listener;
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        String action = intent.getAction();
        if (ACTION_STOP.equals(action)) {
            stopRecordingInternal(true);
            return START_NOT_STICKY;
        }

        if (ACTION_START.equals(action)) {
            if (sIsRecording) {
                return START_NOT_STICKY;
            }
            int resultCode = intent.getIntExtra(EXTRA_RESULT_CODE, 0);
            Intent resultData = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? intent.getParcelableExtra(EXTRA_RESULT_DATA, Intent.class)
                : intent.getParcelableExtra(EXTRA_RESULT_DATA);
            boolean includeMic = intent.getBooleanExtra(EXTRA_INCLUDE_MIC, false);

            if (resultData == null) {
                notifyError("Screen capture permission data was missing.");
                stopSelf();
                return START_NOT_STICKY;
            }

            boolean canUseMic = includeMic &&
                checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;

            startForegroundNotification(canUseMic);
            startRecordingInternal(resultCode, resultData, canUseMic);
        }

        return START_NOT_STICKY;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Screen Recording",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Active screen recording controls");
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    private void startForegroundNotification(boolean includeMic) {
        createNotificationChannel();

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPendingIntent = PendingIntent.getActivity(
            this,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent stopIntent = new Intent(this, ScreenRecorderService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPendingIntent = PendingIntent.getService(
            this,
            1,
            stopIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_menu_camera)
            .setContentTitle("Toolverse Screen Recorder")
            .setContentText("Recording screen… Tap Stop to finish.")
            .setContentIntent(openPendingIntent)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .addAction(android.R.drawable.ic_media_pause, "Stop", stopPendingIntent)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            int serviceType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && includeMic) {
                serviceType |= ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE;
            }
            startForeground(NOTIFICATION_ID, notification, serviceType);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private void startRecordingInternal(int resultCode, Intent resultData, boolean includeMic) {
        try {
            isStopping = false;
            MediaProjectionManager projectionManager =
                (MediaProjectionManager) getSystemService(Context.MEDIA_PROJECTION_SERVICE);
            if (projectionManager == null) {
                throw new IllegalStateException("MediaProjection service is unavailable.");
            }

            mediaProjection = projectionManager.getMediaProjection(resultCode, resultData);
            if (mediaProjection == null) {
                throw new IllegalStateException("Could not obtain MediaProjection session.");
            }

            projectionCallback = new MediaProjection.Callback() {
                @Override
                public void onStop() {
                    mainHandler.post(() -> {
                        if (!isStopping && sIsRecording) {
                            stopRecordingInternal(true);
                        }
                    });
                }
            };
            mediaProjection.registerCallback(projectionCallback, mainHandler);

            DisplayMetrics metrics = new DisplayMetrics();
            WindowManager wm = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) {
                wm.getDefaultDisplay().getRealMetrics(metrics);
            } else {
                metrics = getResources().getDisplayMetrics();
            }

            int rawWidth = Math.max(2, metrics.widthPixels);
            int rawHeight = Math.max(2, metrics.heightPixels);
            int density = metrics.densityDpi;

            // Scale down to max 1080p on the short edge for broad H.264 encoder compatibility
            int maxDim = 1920;
            int maxSide = Math.max(rawWidth, rawHeight);
            double scale = maxSide > maxDim ? (double) maxDim / maxSide : 1.0;
            int width = Math.max(2, ((int) Math.round(rawWidth * scale)) & ~1);
            int height = Math.max(2, ((int) Math.round(rawHeight * scale)) & ~1);

            File dir = new File(getCacheDir(), "screen_recordings");
            if (!dir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
            }
            // Clean previous temp recordings
            File[] oldFiles = dir.listFiles();
            if (oldFiles != null) {
                for (File f : oldFiles) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }

            String filename = "toolverse-screen-" + System.currentTimeMillis() + ".mp4";
            outputFile = new File(dir, filename);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                mediaRecorder = new MediaRecorder(this);
            } else {
                mediaRecorder = new MediaRecorder();
            }

            if (includeMic) {
                mediaRecorder.setAudioSource(MediaRecorder.AudioSource.MIC);
            }
            mediaRecorder.setVideoSource(MediaRecorder.VideoSource.SURFACE);
            mediaRecorder.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            mediaRecorder.setOutputFile(outputFile.getAbsolutePath());
            mediaRecorder.setVideoEncoder(MediaRecorder.VideoEncoder.H264);
            if (includeMic) {
                mediaRecorder.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
                mediaRecorder.setAudioEncodingBitRate(128000);
                mediaRecorder.setAudioSamplingRate(44100);
            }
            mediaRecorder.setVideoSize(width, height);
            mediaRecorder.setVideoFrameRate(30);
            mediaRecorder.setVideoEncodingBitRate(6_000_000);

            mediaRecorder.prepare();

            virtualDisplay = mediaProjection.createVirtualDisplay(
                "ToolverseScreenRecorder",
                width,
                height,
                density,
                DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
                mediaRecorder.getSurface(),
                null,
                mainHandler
            );

            mediaRecorder.start();
            sIsRecording = true;
            sStartedAtMs = System.currentTimeMillis();
            sLastRecording = null;

            Listener listener = sListener;
            if (listener != null) {
                listener.onStarted(sStartedAtMs);
            }
        } catch (IOException | RuntimeException e) {
            cleanupResources();
            sIsRecording = false;
            sStartedAtMs = 0L;
            if (outputFile != null && outputFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                outputFile.delete();
            }
            stopForegroundCompat();
            notifyError("Could not start screen recording: " + (e.getMessage() != null ? e.getMessage() : e.getClass().getSimpleName()));
            stopSelf();
        }
    }

    private void stopRecordingInternal(boolean notifyStop) {
        if (isStopping) return;
        isStopping = true;

        long durationMs = sStartedAtMs > 0 ? Math.max(0L, System.currentTimeMillis() - sStartedAtMs) : 0L;
        File finishedFile = outputFile;

        if (mediaRecorder != null) {
            try {
                mediaRecorder.stop();
            } catch (RuntimeException ignored) {
                // Stop can throw if recording was too short or failed before first frame
            }
        }

        cleanupResources();
        sIsRecording = false;
        sStartedAtMs = 0L;
        stopForegroundCompat();

        RecordingInfo info = null;
        if (finishedFile != null && finishedFile.exists() && finishedFile.length() > 0) {
            info = new RecordingInfo(
                finishedFile.getAbsolutePath(),
                finishedFile.getName(),
                "video/mp4",
                durationMs,
                finishedFile.length()
            );
            sLastRecording = info;
        }

        if (notifyStop) {
            Listener listener = sListener;
            if (listener != null) {
                if (info != null) {
                    listener.onStopped(info);
                } else {
                    listener.onError("Recording was too short or empty.");
                }
            }
        }

        stopSelf();
    }

    private void cleanupResources() {
        if (virtualDisplay != null) {
            try {
                virtualDisplay.release();
            } catch (Exception ignored) {}
            virtualDisplay = null;
        }
        if (mediaRecorder != null) {
            try {
                mediaRecorder.reset();
            } catch (Exception ignored) {}
            try {
                mediaRecorder.release();
            } catch (Exception ignored) {}
            mediaRecorder = null;
        }
        if (mediaProjection != null) {
            try {
                if (projectionCallback != null) {
                    mediaProjection.unregisterCallback(projectionCallback);
                }
            } catch (Exception ignored) {}
            try {
                mediaProjection.stop();
            } catch (Exception ignored) {}
            mediaProjection = null;
            projectionCallback = null;
        }
    }

    private void stopForegroundCompat() {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                stopForeground(STOP_FOREGROUND_REMOVE);
            } else {
                stopForeground(true);
            }
        } catch (Exception ignored) {}
    }

    private void notifyError(String message) {
        Listener listener = sListener;
        if (listener != null) {
            listener.onError(message);
        }
    }

    @Override
    public void onDestroy() {
        if (sIsRecording && !isStopping) {
            stopRecordingInternal(true);
        } else {
            cleanupResources();
            stopForegroundCompat();
        }
        super.onDestroy();
    }
}
