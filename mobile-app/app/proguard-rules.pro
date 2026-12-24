# JSch picks its ciphers, key exchanges and key types by class name at run time.
-keep class com.jcraft.jsch.** { *; }
-dontwarn com.jcraft.jsch.**

# The terminal's native code looks these up by name.
-keep class org.connectbot.terminal.** { *; }

# Readable crash reports.
-keepattributes SourceFile,LineNumberTable
