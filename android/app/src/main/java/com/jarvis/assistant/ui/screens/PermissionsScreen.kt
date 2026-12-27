package com.jarvis.assistant.ui.screens

import android.Manifest
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.permissions.PermissionManager
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.HudSectionTitle
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont

@Composable
fun PermissionsScreen(
    state: JarvisUiState,
    permissionManager: PermissionManager,
    onRefreshAndSync: () -> Unit,
) {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        onRefreshAndSync()
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            HudSectionTitle("Permissions & Special Access")
            Text(
                text = "JARVIS remains usable even when optional permissions are denied. Nothing is assumed granted.",
                fontSize = 12.sp,
                color = JarvisColors.TextMuted,
            )
            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                HudButton(
                    label = "REQUEST RUNTIME",
                    onClick = { launcher.launch(PermissionManager.RUNTIME_PERMISSIONS) },
                    filled = true,
                )
                HudButton(label = "SYNC BACKEND", onClick = onRefreshAndSync)
            }
        }

        items(state.permissions, key = { it.permissionId }) { item ->
            val color = when (item.status) {
                PermissionManager.STATUS_GRANTED -> JarvisColors.Cyan
                PermissionManager.STATUS_DENIED -> JarvisColors.Danger
                else -> JarvisColors.Warning
            }
            HudCard {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(item.label, fontSize = 14.sp, color = JarvisColors.TextPrimary)
                    HudBadge(item.status, color)
                }
                Spacer(Modifier.height(4.dp))
                Text(item.description, fontSize = 12.sp, color = JarvisColors.TextMuted)
                Spacer(Modifier.height(8.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    when (item.permissionId) {
                        "android.permission.BIND_ACCESSIBILITY_SERVICE" -> {
                            HudButton("OPEN ACCESSIBILITY", onClick = {
                                context.startActivity(permissionManager.openAccessibilitySettingsIntent())
                            })
                        }
                        "android.permission.BIND_NOTIFICATION_LISTENER_SERVICE" -> {
                            HudButton("OPEN NOTIF ACCESS", onClick = {
                                context.startActivity(permissionManager.openNotificationListenerSettingsIntent())
                            })
                        }
                        Manifest.permission.WRITE_SETTINGS -> {
                            HudButton("OPEN MODIFY SETTINGS", onClick = {
                                context.startActivity(permissionManager.openWriteSettingsIntent())
                            })
                        }
                        "android.os.battery_optimization" -> {
                            HudButton("OPEN BATTERY SETTINGS", onClick = {
                                context.startActivity(permissionManager.openBatteryOptimizationSettingsIntent())
                            })
                        }
                        else -> {
                            if (item.status != PermissionManager.STATUS_GRANTED) {
                                HudButton("GRANT", onClick = {
                                    launcher.launch(arrayOf(item.permissionId))
                                })
                            }
                        }
                    }
                }
            }
        }

        item {
            HudCard(borderColor = JarvisColors.BorderStrong) {
                Text(
                    "NOTHING PHONE BATTERY NOTE",
                    fontFamily = JetBrainsMonoFont,
                    fontSize = 10.sp,
                    color = JarvisColors.Cyan,
                )
                Spacer(Modifier.height(4.dp))
                Text(
                    "On Nothing OS: Settings → Apps → JARVIS → Battery → select Unrestricted. Lock JARVIS in Recents if the OS terminates foreground listening.",
                    fontSize = 12.sp,
                    color = JarvisColors.TextMuted,
                )
            }
        }
    }
}
