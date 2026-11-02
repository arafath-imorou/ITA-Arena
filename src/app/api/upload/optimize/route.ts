import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export async function POST(request: Request) {
    try {
        const supabase = createClient(supabaseUrl, supabaseServiceKey);
        const formData = await request.formData();
        const file = formData.get('file') as File;
        const folder = (formData.get('folder') as string) || 'candidates-optimized';
        const bucket = (formData.get('bucket') as string) || 'vote_uploads';

        if (!file) {
            return NextResponse.json({ error: 'No file provided' }, { status: 400 });
        }

        // Read file buffer
        const arrayBuffer = await file.arrayBuffer();
        const inputBuffer = Buffer.from(arrayBuffer);

        const isFrame = bucket === 'campaign_frames';
        let optimizedBuffer: Buffer;
        let contentType = 'image/webp';
        let extension = 'webp';

        if (isFrame) {
            // For campaign frames: maintain high-res PNG and transparency
            let sharpInstance = sharp(inputBuffer).ensureAlpha();
            const { data, info } = await sharpInstance.raw().toBuffer({ resolveWithObject: true });
            
            // Clean up baked-in fake checkerboard patterns (gray ~219 & white ~254) if present in cutout area
            const cx = info.width * 0.483;
            const cy = info.height * 0.442;
            const maxR = Math.min(info.width, info.height) * 0.395;
            const bannerTopY = info.height * 0.702;
            let cleanedChecker = false;

            for (let y = 0; y < info.height; y++) {
                for (let x = 0; x < info.width; x++) {
                    const dx = x - cx;
                    const dy = y - cy;
                    if (dx * dx + dy * dy <= maxR * maxR) {
                        const idx = (y * info.width + x) * 4;
                        const r = data[idx];
                        const g = data[idx + 1];
                        const b = data[idx + 2];
                        
                        if (y < bannerTopY) {
                            // Upper photo cutout area: clear fake checkerboard to transparent alpha
                            if (r >= 195 && g >= 195 && b >= 195 && Math.abs(r - g) <= 8 && Math.abs(g - b) <= 8 && Math.abs(r - b) <= 8) {
                                data[idx + 3] = 0;
                                cleanedChecker = true;
                            }
                        } else {
                            // Bottom banner area (Je suis & heart): must remain 100% opaque solid white
                            if (r >= 180 && g >= 180 && b >= 180) {
                                data[idx] = 255;
                                data[idx + 1] = 255;
                                data[idx + 2] = 255;
                                data[idx + 3] = 255;
                                cleanedChecker = true;
                            } else {
                                data[idx + 3] = 255;
                            }
                        }
                    }
                }
            }

            if (cleanedChecker) {
                sharpInstance = sharp(data, { raw: { width: info.width, height: info.height, channels: 4 } });
            }

            optimizedBuffer = await sharpInstance
                .resize({ width: 1500, height: 1500, fit: 'inside', withoutEnlargement: true })
                .png({ quality: 90, compressionLevel: 8 })
                .toBuffer();
            contentType = 'image/png';
            extension = 'png';
        } else {
            // Optimize: convert to WebP, max 800px wide, 75% quality
            optimizedBuffer = await sharp(inputBuffer)
                .resize({ width: 800, height: 1200, fit: 'inside', withoutEnlargement: true })
                .webp({ quality: 75 })
                .toBuffer();
            contentType = 'image/webp';
            extension = 'webp';
        }

        // Generate sanitized, S3/Supabase-safe filename
        const originalName = file.name.replace(/\.(png|jpg|jpeg|gif|bmp|webp)$/i, '');
        const cleanName = (originalName || 'image')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/œ/g, 'oe')
            .replace(/Œ/g, 'OE')
            .replace(/[^a-zA-Z0-9_-]/g, '-')
            .replace(/-+/g, '-')
            .replace(/^-|-$/g, '') || 'image';

        const timestamp = Date.now();
        const filename = `${cleanName}-${timestamp}.${extension}`;
        const storagePath = `${folder}/${filename}`;

        // Upload optimized image
        const { data, error } = await supabase.storage
            .from(bucket)
            .upload(storagePath, optimizedBuffer, {
                contentType,
                cacheControl: '31536000',
                upsert: false
            });

        if (error) {
            console.error('Upload error:', error);
            return NextResponse.json({ error: error.message }, { status: 500 });
        }

        const { data: urlData } = supabase.storage
            .from(bucket)
            .getPublicUrl(storagePath);

        const originalSizeKb = Math.round(inputBuffer.length / 1024);
        const optimizedSizeKb = Math.round(optimizedBuffer.length / 1024);
        const reduction = Math.round((1 - optimizedBuffer.length / inputBuffer.length) * 100);

        return NextResponse.json({
            success: true,
            url: urlData.publicUrl,
            path: storagePath,
            stats: {
                originalKb: originalSizeKb,
                optimizedKb: optimizedSizeKb,
                reduction: `${reduction}%`
            }
        });
    } catch (err: any) {
        console.error('Image optimization API error:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
