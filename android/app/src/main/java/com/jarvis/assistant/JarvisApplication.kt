package com.jarvis.assistant

import android.app.Application
import com.jarvis.assistant.core.AppContainer

class JarvisApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
    }
}
