package com.jarvis.assistant.accessibility

import android.accessibilityservice.AccessibilityService
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import com.jarvis.assistant.core.SafeLogger

data class VisibleUiSummary(
    val packageName: String,
    val visibleTexts: List<String>,
    val clickableLabels: List<String>,
    val editableFieldCount: Int,
)

/**
 * Restricted, user-enabled Accessibility Service.
 * Only inspects allowlisted packages (configured in accessibility_service_config.xml).
 * Never executes arbitrary automation or bypasses Android security.
 */
class JarvisAccessibilityService : AccessibilityService() {

    private val allowedPackages = setOf(
        "com.whatsapp",
        "com.whatsapp.w4b",
        "com.google.android.youtube",
        "com.android.settings",
        "com.google.android.dialer",
        "com.android.dialer",
        "com.google.android.apps.messaging",
    )

    override fun onServiceConnected() {
        super.onServiceConnected()
        AccessibilityState.setConnected(this)
        SafeLogger.info("Accessibility", "JARVIS Accessibility Service connected.")
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        event ?: return
        val pkg = event.packageName?.toString().orEmpty()
        if (pkg.isNotBlank()) {
            AccessibilityState.onForegroundPackage(pkg)
        }
    }

    override fun onInterrupt() {
        SafeLogger.warn("Accessibility", "JARVIS Accessibility Service interrupted.")
    }

    override fun onDestroy() {
        AccessibilityState.setConnected(null)
        super.onDestroy()
    }

    fun readVisibleSummary(): VisibleUiSummary? {
        val root = rootInActiveWindow ?: return null
        val pkg = root.packageName?.toString().orEmpty()
        if (pkg !in allowedPackages) {
            return VisibleUiSummary(
                packageName = pkg,
                visibleTexts = emptyList(),
                clickableLabels = emptyList(),
                editableFieldCount = 0,
            )
        }

        val texts = mutableListOf<String>()
        val clickables = mutableListOf<String>()
        var editCount = 0

        traverse(root, depth = 0, maxDepth = 10) { node ->
            val t = node.text?.toString()?.trim().orEmpty()
            val d = node.contentDescription?.toString()?.trim().orEmpty()
            if (t.isNotEmpty() && texts.size < 40) texts.add(t.take(120))
            if (node.isClickable) {
                val label = t.ifEmpty { d }
                if (label.isNotEmpty() && clickables.size < 25) clickables.add(label.take(80))
            }
            if (node.isEditable) editCount++
        }

        return VisibleUiSummary(
            packageName = pkg,
            visibleTexts = texts,
            clickableLabels = clickables,
            editableFieldCount = editCount,
        )
    }

    fun findNodeByViewId(viewId: String): AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        return runCatching { root.findAccessibilityNodeInfosByViewId(viewId)?.firstOrNull() }.getOrNull()
    }

    fun findClickableByTextOrDesc(candidates: List<String>): AccessibilityNodeInfo? {
        val root = rootInActiveWindow ?: return null
        var matched: AccessibilityNodeInfo? = null
        val lowerCandidates = candidates.map { it.lowercase() }
        traverse(root, depth = 0, maxDepth = 12) { node ->
            if (matched != null) return@traverse
            if (!node.isClickable && !node.isEnabled) return@traverse
            val text = node.text?.toString()?.trim()?.lowercase().orEmpty()
            val desc = node.contentDescription?.toString()?.trim()?.lowercase().orEmpty()
            if (lowerCandidates.any { c -> text == c || desc == c || desc.contains(c) }) {
                matched = node
            }
        }
        return matched
    }

    fun setNodeText(node: AccessibilityNodeInfo, text: String): Boolean {
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        return node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args)
    }

    fun clickNode(node: AccessibilityNodeInfo): Boolean {
        var current: AccessibilityNodeInfo? = node
        var hops = 0
        while (current != null && hops < 4) {
            if (current.isClickable && current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                return true
            }
            current = current.parent
            hops++
        }
        return false
    }

    /**
     * Scrolls the first scrollable node in an allowlisted app forward or backward.
     */
    fun scroll(forward: Boolean): Boolean {
        val root = rootInActiveWindow ?: return false
        val pkg = root.packageName?.toString().orEmpty()
        if (pkg !in allowedPackages) return false

        val action = if (forward) {
            AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
        } else {
            AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        }
        var target: AccessibilityNodeInfo? = null
        traverse(root, depth = 0, maxDepth = 10) { node ->
            if (target == null && node.isScrollable) {
                target = node
            }
        }
        return target?.performAction(action) ?: false
    }

    /**
     * Semantic search helper (no fixed coordinates): locates a Search control or editable
     * input node inside an allowlisted app, enters the query, and verifies the node text.
     */
    fun performSemanticSearch(query: String): Pair<Boolean, String> {
        val clean = query.trim()
        if (clean.isEmpty()) return false to "Search query is empty."
        val root = rootInActiveWindow ?: return false to "Active window unavailable."
        val pkg = root.packageName?.toString().orEmpty()
        if (pkg !in allowedPackages) return false to "Package $pkg is not allowlisted for accessibility automation."

        // Step 1: If no editable field is visible yet, try tapping a semantic Search button.
        var editNode = findFirstEditableNode(root)
        if (editNode == null) {
            val searchBtn = findClickableByTextOrDesc(listOf("search", "search youtube", "search whatsapp"))
                ?: return false to "Could not locate a Search button in $pkg."
            if (!clickNode(searchBtn)) {
                return false to "Failed tapping Search control in $pkg."
            }
            val refreshed = rootInActiveWindow ?: return false to "Window closed after opening search."
            editNode = findFirstEditableNode(refreshed)
                ?: return false to "Search input field did not appear in $pkg."
        }

        if (!setNodeText(editNode, clean)) {
            return false to "Could not enter query into search input in $pkg."
        }
        val actual = editNode.text?.toString().orEmpty()
        return if (actual.contains(clean, ignoreCase = true)) {
            true to "Entered search query \"$clean\" in $pkg (verified)."
        } else {
            false to "Entered text could not be verified in search input."
        }
    }

    private fun findFirstEditableNode(root: AccessibilityNodeInfo): AccessibilityNodeInfo? {
        var found: AccessibilityNodeInfo? = null
        traverse(root, depth = 0, maxDepth = 12) { node ->
            if (found == null && node.isEditable) {
                found = node
            }
        }
        return found
    }

    /**
     * Performs standard Android back navigation (only from allowlisted screens).
     */
    fun pressBack(): Boolean {
        val pkg = rootInActiveWindow?.packageName?.toString().orEmpty()
        if (pkg.isNotEmpty() && pkg !in allowedPackages) return false
        return performGlobalAction(GLOBAL_ACTION_BACK)
    }

    /**
     * Returns a compact bounded hierarchy snapshot for debugging/diagnostics (never uploads automatically).
     */
    fun dumpCompactHierarchy(maxNodes: Int = 60): List<String> {
        val root = rootInActiveWindow ?: return emptyList()
        val pkg = root.packageName?.toString().orEmpty()
        if (pkg !in allowedPackages) return listOf("BLOCKED_PACKAGE:$pkg")

        val lines = mutableListOf<String>()
        fun walk(node: AccessibilityNodeInfo?, depth: Int) {
            if (node == null || depth > 8 || lines.size >= maxNodes) return
            val cls = node.className?.toString()?.substringAfterLast('.').orEmpty()
            val text = node.text?.toString()?.trim()?.take(40).orEmpty()
            val desc = node.contentDescription?.toString()?.trim()?.take(40).orEmpty()
            val id = node.viewIdResourceName?.substringAfterLast('/').orEmpty()
            val flags = buildString {
                if (node.isClickable) append('C')
                if (node.isEditable) append('E')
                if (node.isScrollable) append('S')
            }
            if (text.isNotEmpty() || desc.isNotEmpty() || flags.isNotEmpty()) {
                val indent = "  ".repeat(depth.coerceAtMost(6))
                lines.add("$indent$cls[$flags] id=$id text=\"$text\" desc=\"$desc\"")
            }
            for (i in 0 until node.childCount) {
                walk(runCatching { node.getChild(i) }.getOrNull(), depth + 1)
            }
        }
        walk(root, 0)
        return lines
    }

    fun isPackageInForeground(targetPackage: String): Boolean =
        rootInActiveWindow?.packageName?.toString() == targetPackage

    fun isTextVisibleOnScreen(snippet: String): Boolean {
        val needle = snippet.trim()
        if (needle.isEmpty()) return false
        val root = rootInActiveWindow ?: return false
        var found = false
        traverse(root, depth = 0, maxDepth = 14) { node ->
            if (found) return@traverse
            val text = node.text?.toString().orEmpty()
            if (text.contains(needle, ignoreCase = true)) {
                found = true
            }
        }
        return found
    }

    private fun traverse(
        node: AccessibilityNodeInfo?,
        depth: Int,
        maxDepth: Int,
        visitor: (AccessibilityNodeInfo) -> Unit,
    ) {
        if (node == null || depth > maxDepth) return
        visitor(node)
        val count = node.childCount
        for (i in 0 until count) {
            val child = runCatching { node.getChild(i) }.getOrNull() ?: continue
            traverse(child, depth + 1, maxDepth, visitor)
        }
    }
}
