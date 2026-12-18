package app.overhead.display;

import android.content.Intent;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;

/** JS bridge: Verify.open({ url }) shows VerifyActivity and resolves when the person closes it. */
@CapacitorPlugin(name = "Verify")
public class VerifyPlugin extends Plugin {
    @PluginMethod
    public void open(PluginCall call) {
        String url = call.getString("url");
        // only LiveATC: this screen exists for its check and nothing else
        if (url == null || !(url.startsWith("https://www.liveatc.net/") || url.startsWith("https://d.liveatc.net/"))) {
            call.reject("unsupported url");
            return;
        }
        Intent i = new Intent(getContext(), VerifyActivity.class);
        i.putExtra(VerifyActivity.EXTRA_URL, url);
        startActivityForResult(call, i, "onClosed");
    }

    @ActivityCallback
    private void onClosed(PluginCall call, ActivityResult result) {
        if (call != null) call.resolve();
    }
}
