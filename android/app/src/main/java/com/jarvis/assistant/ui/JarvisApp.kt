package com.jarvis.assistant.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.ui.components.ConfirmationModal
import com.jarvis.assistant.ui.components.StartupOverlay
import com.jarvis.assistant.ui.navigation.JarvisRoute
import com.jarvis.assistant.ui.screens.AssistantScreen
import com.jarvis.assistant.ui.screens.CapabilitiesScreen
import com.jarvis.assistant.ui.screens.DiagnosticsScreen
import com.jarvis.assistant.ui.screens.HistoryScreen
import com.jarvis.assistant.ui.screens.MemoryScreen
import com.jarvis.assistant.ui.screens.PermissionsScreen
import com.jarvis.assistant.ui.screens.VoiceSettingsScreen
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont
import com.jarvis.assistant.ui.viewmodel.JarvisViewModel

@Composable
fun JarvisApp(viewModel: JarvisViewModel) {
    val state by viewModel.uiState.collectAsState()
    val speechIn by viewModel.speechInputState.collectAsState()
    val speechOut by viewModel.speechOutputState.collectAsState()
    val handsFree by viewModel.handsFreeLoop.collectAsState()
    val wakeWord by viewModel.wakeWordStatus.collectAsState()
    val safeLogs by viewModel.safeLogs.collectAsState()
    var currentRoute by remember { mutableStateOf(JarvisRoute.ASSISTANT) }
    var showSplash by remember { mutableStateOf(true) }

    Box(modifier = Modifier.fillMaxSize().background(JarvisColors.Background)) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .statusBarsPadding()
            .navigationBarsPadding(),
    ) {
        // Optional transient HUD banner
        state.statusBanner?.let { banner ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(JarvisColors.Surface)
                    .border(0.5.dp, JarvisColors.Cyan)
                    .padding(horizontal = 12.dp, vertical = 6.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = banner,
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = JarvisColors.Cyan,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = "OK",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = JarvisColors.TextPrimary,
                    modifier = Modifier.clickable { viewModel.clearBanner() }.padding(start = 10.dp),
                )
            }
        }

        // Screen content
        Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
            when (currentRoute) {
                JarvisRoute.ASSISTANT -> AssistantScreen(
                    state = state,
                    speechIn = speechIn,
                    speechOut = speechOut,
                    handsFree = handsFree,
                    wakeWord = wakeWord,
                    onSend = viewModel::sendMessage,
                    onMicClick = viewModel::startVoicePushToTalk,
                    onToggleLoop = viewModel::toggleHandsFreeLoop,
                    onToggleSpeakReplies = {
                        viewModel.updateSettings { it.copy(speakReplies = !it.speakReplies) }
                    },
                    onStopSpeaking = viewModel::stopSpeaking,
                    onCancelTask = viewModel::cancelActiveTask,
                    onOpenSettings = { currentRoute = JarvisRoute.SETTINGS },
                )

                JarvisRoute.HISTORY -> HistoryScreen(
                    state = state,
                    onSync = viewModel::syncHistory,
                    onClear = viewModel::clearHistory,
                )

                JarvisRoute.MEMORY -> MemoryScreen(
                    state = state,
                    onRefresh = viewModel::syncMemory,
                    onSaveFact = viewModel::saveFact,
                    onDeleteFact = viewModel::deleteFact,
                    onAddNote = viewModel::addNote,
                    onDeleteNote = viewModel::deleteNote,
                    onDeleteReminder = viewModel::deleteReminder,
                    onDeleteTimer = viewModel::deleteTimer,
                )

                JarvisRoute.PERMISSIONS -> PermissionsScreen(
                    state = state,
                    permissionManager = viewModel.permissions,
                    onRefreshAndSync = viewModel::syncPermissionsToBackend,
                )

                JarvisRoute.SETTINGS -> VoiceSettingsScreen(
                    state = state,
                    wakeWord = wakeWord,
                    onSaveCredentials = viewModel::saveBackendCredentials,
                    onClearToken = viewModel::clearToken,
                    onUpdateSettings = viewModel::updateSettings,
                    onToggleWakeWord = viewModel::toggleWakeWordService,
                    onTestGreeting = viewModel::testWakeGreeting,
                )

                JarvisRoute.CAPABILITIES -> CapabilitiesScreen(
                    state = state,
                    intentController = viewModel.intentController,
                    onRefreshDevice = viewModel::refreshLocalStatus,
                )

                JarvisRoute.DIAGNOSTICS -> DiagnosticsScreen(
                    state = state,
                    wakeWord = wakeWord,
                    safeLogs = safeLogs,
                    onRefresh = {
                        viewModel.refreshBackendStatus()
                        viewModel.loadDiagnostics()
                    },
                )
            }
        }

        // Minimal HUD bottom navigation bar
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(JarvisColors.Surface)
                .border(0.5.dp, JarvisColors.Border)
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 8.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            JarvisRoute.entries.forEach { route ->
                val selected = route == currentRoute
                Box(
                    modifier = Modifier
                        .border(
                            1.dp,
                            if (selected) JarvisColors.Cyan else JarvisColors.Border,
                        )
                        .background(if (selected) JarvisColors.CyanDim else JarvisColors.Background)
                        .clickable {
                            currentRoute = route
                            if (route == JarvisRoute.PERMISSIONS || route == JarvisRoute.CAPABILITIES) {
                                viewModel.refreshLocalStatus()
                            } else if (route == JarvisRoute.DIAGNOSTICS) {
                                viewModel.loadDiagnostics()
                            }
                        }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                ) {
                    Text(
                        text = route.label,
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        letterSpacing = 1.sp,
                        color = if (selected) JarvisColors.Cyan else JarvisColors.TextMuted,
                    )
                }
            }
        }
    }

    // Explicit sensitive-action confirmation modal
    state.pendingConfirmation?.let { pending ->
        ConfirmationModal(
            confirmation = pending,
            onConfirm = { viewModel.respondConfirmation(approved = true) },
            onCancel = { viewModel.respondConfirmation(approved = false) },
        )
    }

    if (showSplash) {
        StartupOverlay(onFinished = { showSplash = false })
    }
    }
}
