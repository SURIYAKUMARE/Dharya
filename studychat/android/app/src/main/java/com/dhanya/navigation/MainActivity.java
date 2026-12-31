package com.dhanya.navigation;

import android.os.Bundle;
import android.content.ContentValues;
import android.net.Uri;
import android.provider.MediaStore;
import android.util.Base64;
import java.io.OutputStream;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(ArchiveSaver.class);
        super.onCreate(state);
        ready=true;
        if(android.os.Build.VERSION.SDK_INT>=33)setRecentsScreenshotEnabled(false);
    }

    private boolean ready;
    private boolean stopped;
    private boolean awaitingResult;

    @Override public void startActivityForResult(android.content.Intent intent, int code, Bundle options) {
        if (code >= 0) awaitingResult = true;
        try { super.startActivityForResult(intent, code, options); }
        catch (RuntimeException e) { awaitingResult = false; throw e; }
    }

    @Override public void onStop() {
        stopped = true;
        super.onStop();
    }

    @Override public void onResume() {
        super.onResume();
        // A file picker or camera result belongs to the current conversation.
        if (stopped && !awaitingResult) showLibrary();
        stopped = false;
        awaitingResult = false;
    }

    @Override protected void onNewIntent(android.content.Intent intent) {
        if (ready && (intent.hasExtra("google.message_id") || intent.hasExtra("LocalNotificationId")
                || android.content.Intent.ACTION_MAIN.equals(intent.getAction()))) {
            stopped = false;
            showLibrary();
        }
        super.onNewIntent(intent);
    }

    private void showLibrary() {
        if (bridge == null || bridge.getWebView() == null) return;
        android.webkit.WebView web = bridge.getWebView();
        web.setAlpha(0f);
        web.evaluateJavascript("window.dispatchEvent(new Event('enghub-library'))", result ->
            web.postVisualStateCallback(0, new android.webkit.WebView.VisualStateCallback(){
                @Override public void onComplete(long id){web.setAlpha(1f);}
            }));
    }

    @CapacitorPlugin(name="ArchiveSaver")
    public static class ArchiveSaver extends Plugin {
        private Uri uri;
        private OutputStream stream;
        private void cancel() {
            try { if(stream!=null) stream.close(); } catch(Exception ignored) {}
            try { if(uri!=null) getContext().getContentResolver().delete(uri,null,null); } catch(Exception ignored) {}
            stream=null;
            uri=null;
        }
        @PluginMethod public void start(PluginCall call) {
            if(android.os.Build.VERSION.SDK_INT<29) { call.reject("Saving to Downloads requires Android 10 or later."); return; }
            if(uri!=null){call.reject("Backup already running.");return;}
            try {
                ContentValues values=new ContentValues();
                values.put("_display_name","ENGHUB-"+System.currentTimeMillis()+".ehb");
                String name=call.getString("name");
                if(name!=null && name.matches("ENGHUB-[0-9]+[.]ehb")) values.put("_display_name",name);
                values.put("mime_type","application/octet-stream");
                values.put("is_pending",1);
                uri=getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI,values);
                stream=getContext().getContentResolver().openOutputStream(uri);
                if(stream==null) throw new java.io.IOException();
                call.resolve();
            }catch(Exception ex){cancel();call.reject("Cannot create a file in Downloads.");}
        }
        @PluginMethod public void chunk(PluginCall call) {
            try { stream.write(Base64.decode(call.getString("data"),Base64.DEFAULT));call.resolve(); }
            catch(Exception ex){cancel();call.reject("Backup write failed.");}
        }
        @PluginMethod public void finish(PluginCall call) {
            try {
                stream.close();
                ContentValues done=new ContentValues();
                done.put("is_pending",0);
                if(getContext().getContentResolver().update(uri,done,null,null)!=1)throw new java.io.IOException();
                uri=null;stream=null;call.resolve();
            }catch(Exception ex){cancel();call.reject("Cannot finish backup.");}
        }
        @PluginMethod public void abort(PluginCall call){cancel();call.resolve();}
        @Override protected void handleOnDestroy(){cancel();}
    }
}
