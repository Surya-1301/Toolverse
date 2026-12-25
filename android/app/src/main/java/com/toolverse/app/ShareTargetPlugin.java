package com.toolverse.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.ArrayList;
import java.util.List;

/**
 * Receives files shared into Toolverse via Android ACTION_SEND / ACTION_SEND_MULTIPLE
 * and exposes them to the WebView for automatic loading into File Sharing.
 */
@CapacitorPlugin(name = "ToolverseShareTarget")
public class ShareTargetPlugin extends Plugin {

  private static final List<JSObject> pendingFiles = new ArrayList<>();
  private static ShareTargetPlugin activeInstance;

  @Override
  public void load() {
    super.load();
    activeInstance = this;
  }

  @Override
  protected void handleOnDestroy() {
    if (activeInstance == this) {
      activeInstance = null;
    }
    super.handleOnDestroy();
  }

  public static void enqueueFiles(List<JSObject> files) {
    if (files == null || files.isEmpty()) return;
    synchronized (pendingFiles) {
      pendingFiles.clear();
      pendingFiles.addAll(files);
    }
    ShareTargetPlugin inst = activeInstance;
    if (inst != null) {
      JSObject payload = new JSObject();
      payload.put("count", files.size());
      inst.notifyListeners("shareTargetReceived", payload);
    }
  }

  @PluginMethod
  public void getPendingFiles(PluginCall call) {
    JSArray arr = new JSArray();
    synchronized (pendingFiles) {
      for (JSObject item : pendingFiles) {
        arr.put(item);
      }
    }
    JSObject ret = new JSObject();
    ret.put("files", arr);
    call.resolve(ret);
  }

  @PluginMethod
  public void consumePendingFiles(PluginCall call) {
    JSArray arr = new JSArray();
    synchronized (pendingFiles) {
      for (JSObject item : pendingFiles) {
        arr.put(item);
      }
      pendingFiles.clear();
    }
    JSObject ret = new JSObject();
    ret.put("files", arr);
    call.resolve(ret);
  }
}
