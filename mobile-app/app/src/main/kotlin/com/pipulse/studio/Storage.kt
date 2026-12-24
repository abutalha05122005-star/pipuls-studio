package com.pipulse.studio

import java.io.File
import java.io.FileOutputStream
import java.nio.file.Files
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import kotlinx.serialization.json.Json

val AppJson = Json { ignoreUnknownKeys = true }

/** Writes the whole text next to the file first, so a crash leaves either the old file or the new one. */
fun File.writeAtomically(text: String) {
    parentFile?.mkdirs()
    val temporary = File(path + ".tmp")
    FileOutputStream(temporary).use {
        it.write(text.toByteArray())
        it.fd.sync()
    }
    Files.move(temporary.toPath(), toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
}
