package com.jarvis.assistant.ui.navigation

enum class JarvisRoute(val route: String, val label: String) {
    ASSISTANT("assistant", "HUD"),
    HISTORY("history", "LOG"),
    MEMORY("memory", "MEM"),
    PERMISSIONS("permissions", "PERM"),
    SETTINGS("settings", "VOICE"),
    CAPABILITIES("capabilities", "CAPS"),
    DIAGNOSTICS("diagnostics", "DIAG"),
}
