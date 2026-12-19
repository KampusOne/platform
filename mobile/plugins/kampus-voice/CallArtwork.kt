package app.kampusone.voice

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import androidx.core.app.Person
import androidx.core.graphics.drawable.IconCompat
import com.facebook.drawee.backends.pipeline.Fresco
import com.facebook.imagepipeline.image.CloseableBitmap
import com.facebook.imagepipeline.request.ImageRequest

/** CallStyle avatars are small copies. No URL is fetched by a service or persisted in a notification. */
internal object CallArtwork {
    private fun circle(image: Bitmap): Bitmap {
        val output = Bitmap.createBitmap(144, 144, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(output)
        val side = minOf(image.width, image.height)
        val x = (image.width - side) / 2
        val y = (image.height - side) / 2
        canvas.clipPath(Path().apply { addCircle(72f, 72f, 72f, Path.Direction.CW) })
        canvas.drawBitmap(image, Rect(x, y, x + side, y + side), RectF(0f, 0f, 144f, 144f),
            Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG))
        return output
    }

    // Read only the in-memory copy of the photo already displayed to this caller by React Native.
    fun displayed(uri: String): Bitmap? {
        if (!uri.startsWith("https://")) return null
        return runCatching {
            val pipeline = Fresco.getImagePipeline()
            val request = ImageRequest.fromUri(Uri.parse(uri))
            pipeline.getCachedImage(pipeline.getCacheKey(request, null))?.use { ref ->
                (ref.get() as? CloseableBitmap)?.underlyingBitmap?.let { circle(it) }
            }
        }.getOrNull()
    }

    fun portrait(context: Context, name: String, avatar: String): Bitmap? {
        if (avatar == "group") return null
        val choice = avatar.takeIf { it.startsWith("k1:avatar:") }?.substringAfterLast(':')?.toIntOrNull()
        val id = choice?.takeIf { it in 1..31 } ?: ((name.trim().lowercase().hashCode().toUInt() % 30u).toInt() + 1)
        return runCatching {
            context.assets.open("call-portraits/$id.png").use { source ->
                BitmapFactory.decodeStream(source)?.let { circle(it) }
            }
        }.getOrNull()
    }

    fun person(name: String, photo: Bitmap?): Person = Person.Builder()
        .setName(name.ifBlank { "KampusOne" })
        .setImportant(true)
        .apply { if (photo != null) setIcon(IconCompat.createWithBitmap(photo)) }
        .build()
}
