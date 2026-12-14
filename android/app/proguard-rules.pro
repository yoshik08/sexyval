# Add project specific ProGuard rules here.
# You can control the set of applied configuration files using the
# proguardFiles setting in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# If your project uses WebView with JS, uncomment the following
# and specify the fully qualified class name to the JavaScript interface
# class:
#-keepclassmembers class fqcn.of.javascript.interface.for.webview {
#   public *;
#}

# Line numbers stay in the release build, so a stack trace from a user's logcat can be read with the R8 mapping the
# Release workflow keeps (artifact android-r8-mapping). File names are collapsed to "SourceFile".
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
