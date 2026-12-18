# Preserve JNI native bridge methods for libnetscope.so (Go + gVisor)
-keep class uk.org.netscope.NativeStack {
    native <methods>;
    *** begin(...);
    *** end(...);
    *** push(...);
    *** pull(...);
}

# Preserve Android manifest components
-keep public class uk.org.netscope.MainActivity
-keep public class uk.org.netscope.Firewall
-keep public class uk.org.netscope.FirewallTileService
-keep public class uk.org.netscope.BootReceiver
-keep public class uk.org.netscope.NetScopeViewModel { *; }
