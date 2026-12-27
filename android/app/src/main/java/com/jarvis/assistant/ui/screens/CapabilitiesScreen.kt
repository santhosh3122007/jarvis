package com.jarvis.assistant.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.jarvis.assistant.device.AndroidIntentController
import com.jarvis.assistant.device.CapabilityRegistry
import com.jarvis.assistant.ui.components.HudBadge
import com.jarvis.assistant.ui.components.HudButton
import com.jarvis.assistant.ui.components.HudCard
import com.jarvis.assistant.ui.components.HudSectionTitle
import com.jarvis.assistant.ui.state.JarvisUiState
import com.jarvis.assistant.ui.theme.JarvisColors
import com.jarvis.assistant.ui.theme.JetBrainsMonoFont

@Composable
fun CapabilitiesScreen(
    state: JarvisUiState,
    intentController: AndroidIntentController,
    onRefreshDevice: () -> Unit,
) {
    val specs = CapabilityRegistry.allSpecs()

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(JarvisColors.Background)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                HudSectionTitle("Device Capability Registry")
                HudButton("REFRESH", onClick = onRefreshDevice)
            }
            state.telemetry?.let { t ->
                HudCard(borderColor = JarvisColors.Cyan.copy(alpha = 0.6f)) {
                    Text("${t.deviceName} · ${t.osVersion}", fontFamily = JetBrainsMonoFont, fontSize = 11.sp, color = JarvisColors.TextPrimary)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        "BAT ${t.batteryLevel}%${if (t.isCharging) "+" else ""} · NET ${t.networkType.uppercase()} · VOL ${t.mediaVolumePercent}% · BRI ${t.brightnessPercent}%",
                        fontFamily = JetBrainsMonoFont,
                        fontSize = 10.sp,
                        color = JarvisColors.Cyan,
                    )
                    Spacer(Modifier.height(8.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        HudButton("WI-FI PANEL", onClick = { intentController.openWifiPanel() })
                        HudButton("BLUETOOTH PANEL", onClick = { intentController.openBluetoothPanel() })
                    }
                }
            }
        }

        items(specs, key = { it.id }) { spec ->
            HudCard(borderColor = if (spec.supported) JarvisColors.Border else JarvisColors.Danger.copy(alpha = 0.5f)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(spec.title, fontSize = 13.sp, color = JarvisColors.TextPrimary, modifier = Modifier.weight(1f))
                    HudBadge(
                        label = if (spec.supported) "SUPPORTED" else "RESTRICTED",
                        color = if (spec.supported) JarvisColors.Cyan else JarvisColors.Danger,
                    )
                }
                Spacer(Modifier.height(3.dp))
                Text("${spec.id} · ${spec.mechanism}", fontFamily = JetBrainsMonoFont, fontSize = 9.sp, color = JarvisColors.TextMuted)
                spec.limitationNote?.let {
                    Spacer(Modifier.height(4.dp))
                    Text(it, fontSize = 11.sp, color = JarvisColors.Warning)
                }
            }
        }
    }
}
