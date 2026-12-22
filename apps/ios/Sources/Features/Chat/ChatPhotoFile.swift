import ImageIO
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// A picked picture as a model can read it: PNG, JPEG and GIF as they are, HEIC and the rest as JPEG.
enum ChatPhotoFile {
    static func load(_ item: PhotosPickerItem) async throws -> (data: Data, name: String, mime: String)? {
        guard let data = try await item.loadTransferable(type: Data.self) else { return nil }
        return prepare(data)
    }

    /// The longest side a picture is sent at: models look at no more than about this much anyway, and a photo from a
    /// phone's camera is several megabytes that would have to cross a mobile connection first.
    static let longestSide = 2048
    static let keepAsIsBelow = 1_500_000

    static func prepare(_ data: Data) -> (data: Data, name: String, mime: String)? {
        CGImageSourceCreateWithData(data as CFData, nil).flatMap { prepare($0, size: data.count) { data } }
    }
    /// Without reading the whole file first: a share sheet has little memory.
    static func prepare(contentsOf url: URL) -> (data: Data, name: String, mime: String)? {
        guard let source = CGImageSourceCreateWithURL(url as CFURL, nil), let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize else { return nil }
        return prepare(source, size: size) { try? Data(contentsOf: url) }
    }
    static func thumbnail(_ data: Data, side: Int) -> UIImage? {
        let options: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: side]
        return CGImageSourceCreateWithData(data as CFData, nil).flatMap { CGImageSourceCreateThumbnailAtIndex($0, 0, options as CFDictionary) }.map { UIImage(cgImage: $0) }
    }

    private static func prepare(_ source: CGImageSource, size: Int, whole: () -> Data?) -> (data: Data, name: String, mime: String)? {
        let kind = CGImageSourceGetType(source).flatMap { UTType($0 as String) }
        let stem = "Photo-" + UUID().uuidString.prefix(4)
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let width = properties?[kCGImagePropertyPixelWidth] as? Int ?? 0
        let height = properties?[kCGImagePropertyPixelHeight] as? Int ?? 0
        let small = max(width, height) <= longestSide && size <= keepAsIsBelow
        let hasAlpha = properties?[kCGImagePropertyHasAlpha] as? Bool ?? false
        if small, let data = whole() {
            if kind?.conforms(to: .png) == true { return (data, stem + ".png", "image/png") }
            if kind?.conforms(to: .jpeg) == true { return (data, stem + ".jpg", "image/jpeg") }
            if kind?.conforms(to: .gif) == true { return (data, stem + ".gif", "image/gif") }
        }
        // An animation is kept whole unless it is huge; everything else is scaled down and sent as JPEG (PNG when it has transparency).
        if kind?.conforms(to: .gif) == true, size < 8_000_000, let data = whole() { return (data, stem + ".gif", "image/gif") }
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: longestSide,
        ]
        guard let scaled = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        let image = UIImage(cgImage: scaled)
        if hasAlpha, let png = image.pngData() { return (png, stem + ".png", "image/png") }
        guard let jpeg = image.jpegData(compressionQuality: 0.85) else { return nil }
        return (jpeg, stem + ".jpg", "image/jpeg")
    }
}
