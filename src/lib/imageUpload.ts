/**
 * Utilitaire de compression et d'envoi d'images côté client.
 * Évite les erreurs 413 (Payload Too Large) de Vercel (limite à 4.5 Mo)
 * en réduisant automatiquement la taille des photos trop lourdes avant l'envoi.
 */

export async function compressImageClientSide(
    file: File,
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.85
): Promise<File> {
    // Si ce n'est pas une image standard ou si c'est un SVG, ne pas toucher
    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
        return file;
    }

    // Si le fichier fait déjà moins de 1 Mo, pas besoin de pré-compression agressive
    if (file.size <= 1024 * 1024) {
        return file;
    }

    return new Promise((resolve) => {
        const img = new Image();
        const reader = new FileReader();

        reader.onload = (e) => {
            img.src = e.target?.result as string;
        };

        img.onload = () => {
            let width = img.width;
            let height = img.height;

            // Calcul des nouvelles dimensions en préservant le ratio
            if (width > maxWidth) {
                height = Math.round((height * maxWidth) / width);
                width = maxWidth;
            }
            if (height > maxHeight) {
                width = Math.round((width * maxHeight) / height);
                height = maxHeight;
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');

            if (!ctx) {
                resolve(file);
                return;
            }

            ctx.drawImage(img, 0, 0, width, height);

            // Pour les cadres transparents, on garde le format PNG si possible
            const isPng = file.type === 'image/png';
            const outputMime = isPng ? 'image/png' : 'image/jpeg';

            canvas.toBlob(
                (blob) => {
                    if (!blob || blob.size >= file.size) {
                        resolve(file);
                    } else {
                        const newName = isPng 
                            ? file.name 
                            : file.name.replace(/\.[^/.]+$/, "") + ".jpg";
                        const compressedFile = new File([blob], newName, {
                            type: outputMime,
                            lastModified: Date.now()
                        });
                        resolve(compressedFile);
                    }
                },
                outputMime,
                quality
            );
        };

        img.onerror = () => {
            resolve(file);
        };

        reader.readAsDataURL(file);
    });
}

export interface UploadImageOptions {
    file: File;
    folder?: string;
    bucket?: string;
    maxWidth?: number;
    maxHeight?: number;
    quality?: number;
}

export async function uploadOptimizedImage({
    file,
    folder = 'optimized_uploads',
    bucket = 'event-images',
    maxWidth = 1600,
    maxHeight = 1600,
    quality = 0.85
}: UploadImageOptions): Promise<string> {
    // 1. Pré-compression côté client pour les photos lourdes (> 1 Mo)
    const processedFile = await compressImageClientSide(file, maxWidth, maxHeight, quality);

    // 2. Préparation du formulaire
    const fd = new FormData();
    fd.append('file', processedFile);
    fd.append('folder', folder);
    fd.append('bucket', bucket);

    // 3. Appel de l'API d'optimisation
    const res = await fetch('/api/upload/optimize', {
        method: 'POST',
        body: fd
    });

    // 4. Lecture sécurisée du texte pour éviter SyntaxError JSON.parse
    const responseText = await res.text();
    let data: any = null;
    try {
        data = JSON.parse(responseText);
    } catch {
        // La réponse n'est pas du JSON (ex: page HTML d'erreur 413 ou 504 de Vercel/proxy)
    }

    if (!res.ok) {
        if (res.status === 413) {
            throw new Error("L'image est trop volumineuse (limite max : 4.5 Mo). Veuillez choisir une image plus légère.");
        }
        const errorMsg = data?.error || (responseText.length < 200 && responseText.trim() ? responseText.trim() : `Erreur serveur (${res.status})`);
        throw new Error(errorMsg || "Erreur lors de l'envoi de l'image");
    }

    if (!data?.url) {
        throw new Error("L'URL de l'image n'a pas été retournée par le serveur");
    }

    return data.url;
}
