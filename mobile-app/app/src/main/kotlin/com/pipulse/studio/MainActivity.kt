package com.pipulse.studio

import android.graphics.Color
import android.os.Build
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import com.pipulse.studio.ui.AppModel
import com.pipulse.studio.ui.HomeScreen
import com.pipulse.studio.ui.PiPulseTheme
import com.pipulse.studio.ui.VaultScreen

class MainActivity : ComponentActivity() {
    private val model: AppModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge(SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT))
        super.onCreate(savedInstanceState)
        // Keeps passwords and notes out of the picture that the list of recent apps shows.
        if (Build.VERSION.SDK_INT >= 33) setRecentsScreenshotEnabled(false)
        setContent {
            PiPulseTheme {
                val vault = model.vault
                if (vault == null) VaultScreen(model) else HomeScreen(model, vault)
            }
        }
    }

    override fun onStart() {
        super.onStart()
        model.onReturn()
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) model.onLeave()
    }
}
