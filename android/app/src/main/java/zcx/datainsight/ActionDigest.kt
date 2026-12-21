package zcx.datainsight

import java.security.MessageDigest

internal fun actionSha(text: String): String = MessageDigest.getInstance("SHA-256")
    .digest(text.toByteArray(Charsets.UTF_8))
    .joinToString("") { "%02x".format(it) }
