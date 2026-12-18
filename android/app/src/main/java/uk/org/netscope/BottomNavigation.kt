package uk.org.netscope

import androidx.compose.foundation.*
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.List
import androidx.compose.material.icons.outlined.*
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.*
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.*

@Composable
internal fun BottomNavigation(tab: Int, strings: android.content.res.Resources, largeText: Boolean, select: (Int) -> Unit) {
    val palette = LocalNetScopePalette.current
    val sensory = LocalSensory.current
    // Keep saved tab IDs and existing deep links stable.
    val order = listOf(0, 1, 2, 5, 3, 4)
    val navItems = listOf(
        (strings.getString(R.string.tab_overview)) to Icons.Outlined.Home,
        (strings.getString(R.string.tab_apps)) to Icons.AutoMirrored.Outlined.List,
        (strings.getString(R.string.tab_journal)) to Icons.Outlined.Search,
        (strings.getString(R.string.live_title)) to Icons.Outlined.PlayArrow,
        (strings.getString(R.string.tab_tests)) to Icons.Outlined.Build,
        (strings.getString(R.string.tab_more)) to Icons.Outlined.Settings
    )
    val layout = LocalLayout.current
    if (layout.rail) {
        Column(Modifier.width(layout.railWidth.dp).fillMaxHeight().background(palette.navGlass)
            .verticalScroll(rememberScrollState()).padding(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)) {
            navItems.forEachIndexed { index, (name, icon) ->
                val i = order[index]
                val active = tab == i
                val tint = if (active) palette.mintBright else palette.muted
                val item = Modifier.fillMaxWidth().heightIn(min = 48.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(if (active) palette.mintDeep else Color.Transparent)
                    .semantics { selected = active; role = Role.Tab; contentDescription = name }
                    .clickable { sensory?.fire(SensoryEvent.CLOCK_TICK); select(i) }
                    .padding(vertical = 8.dp)
                if (layout.expanded) Row(item.padding(horizontal = 12.dp),
                    verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(icon, null, tint = tint, modifier = Modifier.size(20.dp))
                    Text(name, Modifier.clearAndSetSemantics {}, color = if (active) palette.onSurface else palette.muted, fontSize = 14.sp)
                } else Column(item, horizontalAlignment = Alignment.CenterHorizontally) {
                    Icon(icon, null, tint = tint, modifier = Modifier.size(20.dp))
                    if (!largeText || active) Text(name, Modifier.clearAndSetSemantics {}, color = tint,
                        fontSize = 11.sp, textAlign = androidx.compose.ui.text.style.TextAlign.Center)
                }
            }
        }
        return
    }
    Column(Modifier.fillMaxWidth().background(palette.navGlass), horizontalAlignment = Alignment.CenterHorizontally) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(palette.panelBorder))
        if (largeText) Text(navItems[order.indexOf(tab)].first, color = palette.onSurface,
            fontSize = 14.sp, fontWeight = FontWeight.Medium, modifier = Modifier.padding(top = 4.dp))
        Row(Modifier.widthIn(max = 560.dp).fillMaxWidth().height(if (largeText) 52.dp else 64.dp)) {
            navItems.forEachIndexed { index, (name, icon) ->
                val i = order[index]
                val active = tab == i
                val ink = if (active) palette.mint else palette.muted
                Column(
                    Modifier.weight(1f).fillMaxHeight()
                        .semantics { selected = active; contentDescription = name }
                        .clickable(role = Role.Tab) {
                            sensory?.fire(SensoryEvent.CLOCK_TICK)
                            select(i)
                        },
                    horizontalAlignment = Alignment.CenterHorizontally
                ) {
                    Box(Modifier.width(28.dp).height(2.dp).background(if (active) ink else Color.Transparent))
                    Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically)) {
                        Icon(icon, null, tint = ink, modifier = Modifier.size(20.dp))
                        if (!largeText) Text(name, Modifier.clearAndSetSemantics {},
                            color = if (active) palette.onSurface else palette.secondary,
                            fontSize = if (layout.width >= 384 && layout.font <= 1f) 12.sp else 11.sp,
                            lineHeight = 16.sp, fontWeight = if (active) FontWeight.Medium else FontWeight.Normal,
                            maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            }
        }
    }
}
