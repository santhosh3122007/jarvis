package com.jarvis.assistant

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import com.jarvis.assistant.notifications.JarvisNotificationManager
import com.jarvis.assistant.ui.JarvisApp
import com.jarvis.assistant.ui.theme.JarvisTheme
import com.jarvis.assistant.ui.viewmodel.JarvisViewModel
import com.jarvis.assistant.ui.viewmodel.JarvisViewModelFactory
import com.jarvis.assistant.wakeword.WakeWordStateHolder

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        handleIncomingIntent(intent)
        val app = application as JarvisApplication
        setContent {
            JarvisTheme {
                val vm: JarvisViewModel = viewModel(
                    factory = JarvisViewModelFactory(app.container, applicationContext)
                )
                JarvisApp(viewModel = vm)
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent?.getBooleanExtra(JarvisNotificationManager.EXTRA_PROMPT_WAKE_WORD, false) == true) {
            WakeWordStateHolder.setResumePromptPending(true)
        }
    }
}
