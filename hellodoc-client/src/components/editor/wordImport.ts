/**
 * 将 .docx Word 文档转换为富文本 HTML，并提取内嵌图片上传至服务器。
 */

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const IMAGE_PLACEHOLDER_PREFIX = '__HELLODOC_WORD_IMG_'
const SUPPORTED_WEB_IMAGE_TYPES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/gif',
    'image/webp',
    'image/svg+xml',
    'image/bmp',
])

export const isDocxFile = (file: Pick<File, 'name' | 'type'>): boolean => {
    const name = (file.name || '').toLowerCase()
    return name.endsWith('.docx') || file.type === DOCX_MIME
}

export const isLegacyDocFile = (file: Pick<File, 'name' | 'type'>): boolean => {
    const name = (file.name || '').toLowerCase()
    return name.endsWith('.doc') || file.type === 'application/msword'
}

const extensionFromMime = (mime: string): string => {
    const normalized = mime.toLowerCase().split(';')[0]?.trim() || 'image/png'
    if (normalized === 'image/jpeg' || normalized === 'image/jpg') return 'jpg'
    if (normalized === 'image/svg+xml') return 'svg'
    const sub = normalized.split('/')[1]
    return sub && /^[a-z0-9]+$/i.test(sub) ? sub : 'png'
}

const base64ToUint8Array = (base64: string): Uint8Array => {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return bytes
}

export type UploadWordImages = (files: File[]) => Promise<string[]>

export const convertDocxArrayBufferToHtml = async (
    arrayBuffer: ArrayBuffer,
    uploadImages: UploadWordImages
): Promise<string> => {
    const mammothModule: any = await import('mammoth')
    const mammoth = mammothModule?.default?.convertToHtml ? mammothModule.default : mammothModule

    const extractedFiles: File[] = []
    const placeholders: string[] = []

    const input: Record<string, unknown> = { arrayBuffer }
    const NodeBuffer = (globalThis as { Buffer?: { from: (buf: ArrayBuffer) => unknown } }).Buffer
    if (NodeBuffer) {
        input.buffer = NodeBuffer.from(arrayBuffer)
    }

    const result = await mammoth.convertToHtml(
        input,
        {
            convertImage: mammoth.images.imgElement(async (image: any) => {
                const contentType = String(image.contentType || 'image/png').toLowerCase()
                if (!SUPPORTED_WEB_IMAGE_TYPES.has(contentType)) {
                    // 跳过 WMF/EMF 等浏览器无法直接渲染的矢量格式，避免插入无效图片
                    return { src: '', alt: '' }
                }

                let imageBuffer: ArrayBuffer
                if (typeof image.readAsArrayBuffer === 'function') {
                    imageBuffer = await image.readAsArrayBuffer()
                } else {
                    const base64 = await image.readAsBase64String()
                    imageBuffer = base64ToUint8Array(base64).buffer as ArrayBuffer
                }

                const index = extractedFiles.length
                const ext = extensionFromMime(contentType)
                const file = new File([imageBuffer], `word-image-${index + 1}.${ext}`, { type: contentType })
                const placeholder = `${IMAGE_PLACEHOLDER_PREFIX}${index}__`

                extractedFiles.push(file)
                placeholders.push(placeholder)

                return { src: placeholder }
            }),
        }
    )

    let html: string = result?.value || ''
    if (!html) return ''

    if (extractedFiles.length > 0) {
        const uploadedUrls = await uploadImages(extractedFiles)
        const doc = new DOMParser().parseFromString(html, 'text/html')
        const imgs = Array.from(doc.querySelectorAll('img'))
        for (const img of imgs) {
            const src = img.getAttribute('src') || ''
            const placeholderIndex = placeholders.indexOf(src)
            if (placeholderIndex !== -1) {
                const uploadedUrl = uploadedUrls[placeholderIndex]
                if (uploadedUrl) {
                    img.setAttribute('src', uploadedUrl)
                } else {
                    img.remove()
                }
            } else if (!src) {
                img.remove()
            }
        }
        html = doc.body.innerHTML
    } else if (/<img\b/i.test(html)) {
        // 清理未能转换的空图片节点
        const doc = new DOMParser().parseFromString(html, 'text/html')
        for (const img of Array.from(doc.querySelectorAll('img'))) {
            if (!img.getAttribute('src')) img.remove()
        }
        html = doc.body.innerHTML
    }

    return html
}

export const importWordFile = async (
    file: File,
    uploadImages: UploadWordImages
): Promise<string> => {
    const arrayBuffer = await file.arrayBuffer()
    return convertDocxArrayBufferToHtml(arrayBuffer, uploadImages)
}
