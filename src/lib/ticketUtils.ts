import jsPDF from "jspdf";
import QRCode from "qrcode";

export interface CategoryTheme {
    bg: [number, number, number];
    light: [number, number, number];
    text: [number, number, number];
}

const CATEGORY_PALETTE: CategoryTheme[] = [
    { bg: [29, 78, 216], light: [239, 246, 255], text: [255, 255, 255] },   // Royal Blue
    { bg: [190, 24, 93], light: [253, 242, 248], text: [255, 255, 255] },   // Vibrant Rose / Magenta
    { bg: [4, 120, 87], light: [236, 253, 245], text: [255, 255, 255] },    // Emerald Green
    { bg: [180, 83, 9], light: [255, 251, 235], text: [255, 255, 255] },    // Amber / Gold
    { bg: [109, 40, 217], light: [245, 243, 255], text: [255, 255, 255] },  // Deep Purple
    { bg: [194, 65, 12], light: [255, 247, 237], text: [255, 255, 255] },   // Burnt Orange
    { bg: [15, 118, 110], light: [240, 253, 250], text: [255, 255, 255] },  // Teal
    { bg: [185, 28, 28], light: [254, 242, 242], text: [255, 255, 255] },   // Crimson Red
    { bg: [67, 56, 202], light: [238, 242, 255], text: [255, 255, 255] },   // Indigo
    { bg: [51, 65, 85], light: [248, 250, 252], text: [255, 255, 255] },    // Slate
];

const getPreferredPaletteIndex = (cat: string): number | null => {
    const c = (cat || "").toLowerCase();
    if (c.includes("vvip")) return 4; // Deep Purple
    if (c.includes("vip")) return 3; // Amber / Gold
    if (c.includes("femme") || c.includes("lady") || c.includes("ladies") || c.includes("dame") || c.includes("fille")) return 1; // Vibrant Rose
    if (c.includes("homme") || c.includes("men") || c.includes("monsieur") || c.includes("garcon") || c.includes("garçon")) return 0; // Royal Blue
    if (c.includes("couple") || c.includes("duo")) return 7; // Crimson Red
    if (c.includes("gratuit") || c.includes("free")) return 6; // Teal
    if (c.includes("prevente") || c.includes("prévente") || c.includes("early")) return 2; // Emerald Green
    if (c.includes("standard") || c.includes("regulier") || c.includes("régulier") || c.includes("grand public") || c.includes("simple")) return 0; // Royal Blue
    return null;
};

export const getCategoryColor = (cat: string): CategoryTheme => {
    const preferred = getPreferredPaletteIndex(cat);
    if (preferred !== null) return CATEGORY_PALETTE[preferred];

    // Deterministic hash so different arbitrary category names naturally get different colors
    const normalized = (cat || "standard").trim().toLowerCase();
    let hash = 0;
    for (let i = 0; i < normalized.length; i++) {
        hash = (hash * 31 + normalized.charCodeAt(i)) % CATEGORY_PALETTE.length;
    }
    return CATEGORY_PALETTE[hash];
};

/**
 * Guarantees that every distinct category in a batch receives a visually unique color theme.
 */
export const buildCategoryThemeMap = (categories: string[]): Map<string, CategoryTheme> => {
    const map = new Map<string, CategoryTheme>();
    const usedIndices = new Set<number>();

    const uniqueKeys: string[] = [];
    for (const raw of categories) {
        const key = (raw || "Standard").trim().toLowerCase();
        if (!uniqueKeys.includes(key)) {
            uniqueKeys.push(key);
        }
    }

    for (const key of uniqueKeys) {
        const preferred = getPreferredPaletteIndex(key);
        if (preferred !== null && !usedIndices.has(preferred)) {
            usedIndices.add(preferred);
            map.set(key, CATEGORY_PALETTE[preferred]);
        } else {
            // Find the first unused color in the palette
            let assignedIdx = -1;
            for (let i = 0; i < CATEGORY_PALETTE.length; i++) {
                if (!usedIndices.has(i)) {
                    assignedIdx = i;
                    break;
                }
            }
            if (assignedIdx === -1) {
                assignedIdx = map.size % CATEGORY_PALETTE.length;
            }
            usedIndices.add(assignedIdx);
            map.set(key, CATEGORY_PALETTE[assignedIdx]);
        }
    }

    return map;
};

/**
 * Replaces non-WinAnsi Unicode characters (like U+202F narrow no-break space produced by
 * toLocaleString('fr-FR'), which jsPDF renders as '/') with clean ASCII-safe characters.
 */
export const sanitizePdfText = (text: string): string => {
    return String(text || "")
        .replace(/[\u202f\u00a0]/g, " ")
        .replace(/[’‘]/g, "'")
        .replace(/[“”]/g, '"')
        .replace(/[–—]/g, "-")
        .replace(/œ/g, "oe")
        .replace(/Œ/g, "OE");
};

/**
 * Cleanly formats a ticket price for jsPDF (e.g. "1000 F CFA" instead of "1/000 F CFA").
 */
export const formatTicketPrice = (amount: any): string => {
    if (amount === null || amount === undefined || amount === "") return "0 F CFA";
    const cleaned = String(amount).replace(/[\s\u00a0\u202f]/g, "").replace(/,/g, ".");
    const num = Number(cleaned);
    if (isNaN(num)) {
        const raw = sanitizePdfText(String(amount)).trim();
        return raw.toUpperCase().includes("CFA") || raw.toUpperCase().includes("GRATUIT")
            ? raw
            : `${raw} F CFA`;
    }
    if (num <= 0) return "GRATUIT";
    return `${Math.round(num)} F CFA`;
};

export const getOverlayedImage = async (
    url: string,
    width: number,
    height: number,
    overlayColor: number[],
    overlayOpacity: number = 0.85
): Promise<string | null> => {
    if (typeof window === "undefined") return null;
    try {
        return await new Promise((resolve, reject) => {
            const img = new Image();
            img.setAttribute("crossOrigin", "anonymous");
            img.onload = () => {
                const canvas = document.createElement("canvas");
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext("2d");
                if (!ctx) return reject();
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(0, 0, width, height);
                const imgRatio = img.width / img.height;
                const targetRatio = width / height;
                let drawW, drawH, x, y;
                if (imgRatio > targetRatio) {
                    drawH = height;
                    drawW = height * imgRatio;
                    x = (width - drawW) / 2;
                    y = 0;
                } else {
                    drawW = width;
                    drawH = width / imgRatio;
                    x = 0;
                    y = (height - drawH) / 2;
                }
                ctx.drawImage(img, x, y, drawW, drawH);
                if (overlayOpacity > 0) {
                    ctx.fillStyle = `rgba(${overlayColor[0]}, ${overlayColor[1]}, ${overlayColor[2]}, ${overlayOpacity})`;
                    ctx.fillRect(0, 0, width, height);
                }
                resolve(canvas.toDataURL("image/jpeg", 0.85));
            };
            img.onerror = () => reject();
            img.src = url;
        });
    } catch {
        return null;
    }
};

export const generateTicketPDF = async (ticket: any, event: any) => {
    if (!event || !ticket) return;

    const colors = getCategoryColor(ticket.category);

    // Prepare async parallel rendering tasks
    const [qrDataUrl, stripVisualBase64] = await Promise.all([
        QRCode.toDataURL(ticket.qr_code_key, {
            margin: 1,
            width: 400,
            color: {
                dark: "#1a1a1a",
                light: "#ffffff"
            }
        }),
        event.image_url ? getOverlayedImage(event.image_url, 500, 500, colors.bg, 0.2) : Promise.resolve(null)
    ]);

    const doc = new jsPDF({
        orientation: "landscape",
        unit: "mm",
        format: [196, 80],
        compress: true
    });

    // Top Category Accent Band
    doc.setFillColor(colors.bg[0], colors.bg[1], colors.bg[2]);
    doc.rect(0, 0, 196, 7, "F");
    doc.setTextColor(colors.text[0], colors.text[1], colors.text[2]);
    doc.setFontSize(9);
    doc.setFont("helvetica", "bold");
    doc.text(sanitizePdfText((ticket.category || "Standard").toUpperCase()), 85, 5);

    // Background Header (Left Strip)
    if (stripVisualBase64) {
        doc.addImage(stripVisualBase64, "JPEG", 0, 7, 80, 73);
    } else {
        doc.setFillColor(colors.bg[0], colors.bg[1], colors.bg[2]);
        doc.rect(0, 7, 80, 73, "F");
        doc.setTextColor(colors.text[0], colors.text[1], colors.text[2]);
        doc.setFontSize(12);
        doc.setFont("helvetica", "bold");
        const titleLines = doc.splitTextToSize(sanitizePdfText((event.title || "").toUpperCase()), 60);
        doc.text(titleLines, 40, 44, { align: "center" });
    }

    // Main Content
    doc.setTextColor(colors.bg[0], colors.bg[1], colors.bg[2]);
    doc.setFont("helvetica", "bold");

    const rawTitle = sanitizePdfText((event.title || "").toUpperCase());
    const isLongTitle = rawTitle.length > 20;
    doc.setFontSize(isLongTitle ? 12 : 14);
    const mainTitleLines = doc.splitTextToSize(rawTitle, 52);
    doc.text(mainTitleLines, 85, 16);

    doc.setFontSize(9);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(80, 80, 80);

    let dateStr = "Date à préciser";
    if (event.date) {
        const d = new Date(event.date);
        if (!isNaN(d.getTime())) {
            dateStr = d.toLocaleDateString("fr-FR", {
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric"
            });
        } else {
            dateStr = event.date;
        }
        if (event.time) {
            dateStr += ` à ${event.time}`;
        }
    } else if (event.created_at) {
        const d = new Date(event.created_at);
        dateStr = d.toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });
        if (event.time) {
            dateStr += ` à ${event.time}`;
        }
    }

    const titleOffset = Math.min(mainTitleLines.length * 5.5, 14);
    doc.text(sanitizePdfText(dateStr), 85, 16 + titleOffset);

    // QR Code Section
    doc.addImage(qrDataUrl, "PNG", 148, 26, 38, 38);
    doc.setTextColor(130, 130, 130);
    doc.setFontSize(7);
    doc.text("SCANNEZ À L'ENTRÉE", 167, 68, { align: "center" });

    // Category and Price
    doc.setTextColor(120, 120, 120);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text("CATÉGORIE", 85, 42);

    doc.setTextColor(colors.bg[0], colors.bg[1], colors.bg[2]);
    doc.setFont("helvetica", "bold");
    const catName = sanitizePdfText((ticket.category || "Standard").toUpperCase());
    const isLongCat = catName.length > 12;
    doc.setFontSize(isLongCat ? 8.5 : 10);
    const catLines = doc.splitTextToSize(catName, 30);
    doc.text(catLines, 85, 47);

    doc.setTextColor(120, 120, 120);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text("PRIX", 118, 42);

    doc.setTextColor(colors.bg[0], colors.bg[1], colors.bg[2]);
    doc.setFontSize(10);
    doc.setFont("helvetica", "bold");
    doc.text(formatTicketPrice(ticket.amount), 118, 47);

    // Buyer
    doc.setTextColor(120, 120, 120);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text("ACHETEUR", 85, 60);

    doc.setTextColor(30, 30, 30);
    doc.setFontSize(9.5);
    doc.setFont("helvetica", "bold");
    const buyerName = sanitizePdfText((ticket.user_name || ticket.user_email || "Client").toUpperCase());
    const buyerLines = doc.splitTextToSize(buyerName, 52);
    doc.text(buyerLines, 85, 65);

    // Dotted Separator
    doc.setDrawColor(200, 200, 200);
    doc.setLineDashPattern([1.2, 1.2], 0);
    doc.line(141, 7, 141, 80);

    // Ticket Number
    doc.setTextColor(colors.bg[0], colors.bg[1], colors.bg[2]);
    doc.setFontSize(8);
    doc.setFont("helvetica", "normal");
    doc.text("TICKET N°", 167, 15, { align: "center" });
    doc.setFontSize(13);
    doc.setFont("helvetica", "bold");
    doc.text(`#${String(ticket.ticket_number || 0).padStart(5, "0")}`, 167, 22, { align: "center" });

    doc.setTextColor(180, 180, 180);
    doc.setFontSize(8);
    doc.text("ITA Arena", 113, 75, { align: "center" });

    return doc;
};

export const downloadTicket = async (ticket: any, event: any) => {
    const doc = await generateTicketPDF(ticket, event);
    if (doc) {
        doc.save(`Ticket_ITA_${ticket.ticket_number}.pdf`);
    }
};

/**
 * Draws a compact, high-contrast physical ticket (95 mm x 66 mm) designed for
 * 8 tickets per A4 page (2 columns x 4 rows), with distinct category color bands.
 */
export const drawTicketOnDoc = async (
    doc: jsPDF,
    offsetX: number,
    offsetY: number,
    ticket: any,
    eventData: any,
    posterBase64: string | null,
    themeOverride?: CategoryTheme
) => {
    const W = 95;
    const H = 66;
    const topBandH = 8;
    const bottomBandH = 2.5;
    const leftStripeW = 2.8;
    const stubX = 68.5;

    const theme = themeOverride || getCategoryColor(ticket.category || "Standard");
    const catName = sanitizePdfText((ticket.category || "Standard").toUpperCase());
    const priceText = formatTicketPrice(ticket.amount);
    const ticketNumStr = `#${String(ticket.ticket_number || 0).padStart(5, "0")}`;

    // 1. White Ticket Card Background
    doc.setFillColor(255, 255, 255);
    doc.rect(offsetX, offsetY, W, H, "F");

    // 2. Category Differentiation Bands (Top Header Band + Left Vertical Stripe + Bottom Band)
    doc.setFillColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.rect(offsetX, offsetY, W, topBandH, "F");
    doc.rect(offsetX, offsetY + topBandH, leftStripeW, H - topBandH - bottomBandH, "F");
    doc.rect(offsetX, offsetY + H - bottomBandH, W, bottomBandH, "F");

    // Top Band Text: Category on Left, Ticket Number on Right
    doc.setTextColor(theme.text[0], theme.text[1], theme.text[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(catName.length > 22 ? 7 : 8);
    const topCatText = doc.splitTextToSize(catName, 60)[0] || catName;
    doc.text(topCatText, offsetX + 3.5, offsetY + 5.3);

    doc.setFontSize(7.5);
    doc.text(`TICKET ${ticketNumStr}`, offsetX + W - 3, offsetY + 5.3, { align: "right" });

    // 3. Left Column: Crisp Event Poster + Highlighted Price Box
    const posterX = offsetX + leftStripeW + 2;
    const posterY = offsetY + topBandH + 2;
    const posterSize = 26;

    if (posterBase64) {
        doc.addImage(posterBase64, "JPEG", posterX, posterY, posterSize, posterSize, "EVENT_POSTER", "FAST");
        doc.setDrawColor(225, 225, 225);
        doc.setLineWidth(0.2);
        doc.setLineDashPattern([], 0);
        doc.rect(posterX, posterY, posterSize, posterSize);
    } else {
        doc.setFillColor(theme.light[0], theme.light[1], theme.light[2]);
        doc.setDrawColor(theme.bg[0], theme.bg[1], theme.bg[2]);
        doc.setLineWidth(0.3);
        doc.rect(posterX, posterY, posterSize, posterSize, "FD");
        doc.setTextColor(theme.bg[0], theme.bg[1], theme.bg[2]);
        doc.setFont("helvetica", "bold");
        doc.setFontSize(8);
        const fallbackLines = doc.splitTextToSize(sanitizePdfText((eventData.title || "EVENT").toUpperCase()), posterSize - 3).slice(0, 3);
        doc.text(fallbackLines, posterX + posterSize / 2, posterY + posterSize / 2 - (fallbackLines.length - 1) * 1.8, { align: "center" });
    }

    // Price Box right below the poster
    const priceBoxY = posterY + posterSize + 2.2;
    const priceBoxH = 14;
    doc.setFillColor(theme.light[0], theme.light[1], theme.light[2]);
    doc.setDrawColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.setLineWidth(0.35);
    doc.setLineDashPattern([], 0);
    doc.roundedRect(posterX, priceBoxY, posterSize, priceBoxH, 1.5, 1.5, "FD");

    doc.setTextColor(100, 116, 139);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.5);
    doc.text("PRIX", posterX + posterSize / 2, priceBoxY + 4.2, { align: "center" });

    doc.setTextColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(priceText.length > 11 ? 7 : 8.5);
    doc.text(priceText, posterX + posterSize / 2, priceBoxY + 10.6, { align: "center" });

    // ITA Arena subtle footer under Price Box
    doc.setTextColor(160, 160, 160);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.5);
    doc.text("ITA Arena", posterX + posterSize / 2, offsetY + H - bottomBandH - 2, { align: "center" });

    // 4. Middle Column: Event Info, Category Badge, Buyer
    const midX = posterX + posterSize + 2.2;
    const midW = offsetX + stubX - midX - 1.5;

    // Event Title
    const rawTitle = sanitizePdfText((eventData.title || "").toUpperCase());
    doc.setTextColor(17, 24, 39);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(rawTitle.length > 26 ? 8 : 9);
    const mainTitleLines = doc.splitTextToSize(rawTitle, midW).slice(0, 2);
    doc.text(mainTitleLines, midX, offsetY + topBandH + 5);

    // Date & Time
    let dateStr = "Date à préciser";
    if (eventData.date) {
        dateStr = String(eventData.date);
        if (eventData.time) {
            dateStr += ` à ${eventData.time}`;
        }
    } else if (eventData.created_at) {
        const d = new Date(eventData.created_at);
        dateStr = d.toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
    }
    dateStr = sanitizePdfText(dateStr);

    let cursorY = offsetY + topBandH + 5 + mainTitleLines.length * 3.8 + 1.2;
    doc.setTextColor(75, 85, 99);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    const dateLines = doc.splitTextToSize(dateStr, midW).slice(0, 2);
    doc.text(dateLines, midX, cursorY);

    // Optional Location
    if (eventData.location) {
        cursorY += dateLines.length * 3 + 1;
        doc.setTextColor(107, 114, 128);
        doc.setFont("helvetica", "normal");
        doc.setFontSize(6);
        const locLines = doc.splitTextToSize(sanitizePdfText(eventData.location), midW).slice(0, 1);
        doc.text(locLines, midX, cursorY);
    }

    // Category Badge (solid colored pill for immediate visual distinction)
    const catSectionY = offsetY + topBandH + 28.5;
    doc.setTextColor(107, 114, 128);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.5);
    doc.text("CATÉGORIE", midX, catSectionY);

    doc.setFillColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.roundedRect(midX, catSectionY + 1.2, midW, 6.8, 1.2, 1.2, "F");
    doc.setTextColor(theme.text[0], theme.text[1], theme.text[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(catName.length > 16 ? 6 : 7);
    const pillCatText = doc.splitTextToSize(catName, midW - 2.5)[0] || catName;
    doc.text(pillCatText, midX + midW / 2, catSectionY + 5.7, { align: "center" });

    // Buyer
    const buyerSectionY = catSectionY + 13;
    doc.setTextColor(107, 114, 128);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.5);
    doc.text("ACHETEUR", midX, buyerSectionY);

    doc.setTextColor(31, 41, 55);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.8);
    const buyerName = sanitizePdfText((ticket.user_name || ticket.user_email || "Client").toUpperCase());
    const buyerLines = doc.splitTextToSize(buyerName, midW).slice(0, 2);
    doc.text(buyerLines, midX, buyerSectionY + 3.5);

    // 5. Vertical Dotted Perforation Separator
    doc.setDrawColor(190, 190, 190);
    doc.setLineWidth(0.25);
    doc.setLineDashPattern([1.2, 1.2], 0);
    doc.line(offsetX + stubX, offsetY + topBandH, offsetX + stubX, offsetY + H - bottomBandH);

    // 6. Right Stub: Ticket Number, QR Code & Mini Category/Price Tag
    const stubCenterX = offsetX + stubX + (W - stubX) / 2;

    doc.setTextColor(107, 114, 128);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.5);
    doc.text("TICKET N°", stubCenterX, offsetY + topBandH + 4.2, { align: "center" });

    doc.setTextColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.text(ticketNumStr, stubCenterX, offsetY + topBandH + 8.5, { align: "center" });

    const qrDataUrl = await QRCode.toDataURL(ticket.qr_code_key || "invalid", {
        margin: 1,
        width: 320,
        color: { dark: "#111827", light: "#ffffff" }
    });
    const qrSize = 22;
    doc.addImage(qrDataUrl, "PNG", stubCenterX - qrSize / 2, offsetY + topBandH + 10.5, qrSize, qrSize);

    doc.setTextColor(107, 114, 128);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(4.8);
    doc.text("SCANNEZ À L'ENTRÉE", stubCenterX, offsetY + topBandH + 35.2, { align: "center" });

    // Colored stub tag so even detached stubs remain visually differentiated
    const stubTagW = 22;
    const stubTagH = 10.5;
    const stubTagX = stubCenterX - stubTagW / 2;
    const stubTagY = offsetY + topBandH + 38.2;
    doc.setFillColor(theme.light[0], theme.light[1], theme.light[2]);
    doc.setDrawColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.setLineWidth(0.25);
    doc.setLineDashPattern([], 0);
    doc.roundedRect(stubTagX, stubTagY, stubTagW, stubTagH, 1, 1, "FD");

    doc.setTextColor(theme.bg[0], theme.bg[1], theme.bg[2]);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(5.2);
    const stubCat = doc.splitTextToSize(catName, stubTagW - 2)[0] || catName;
    doc.text(stubCat, stubCenterX, stubTagY + 4, { align: "center" });

    doc.setTextColor(17, 24, 39);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.2);
    doc.text(priceText, stubCenterX, stubTagY + 8.5, { align: "center" });

    // 7. Outer Cutting Border
    doc.setDrawColor(175, 175, 175);
    doc.setLineWidth(0.2);
    doc.setLineDashPattern([], 0);
    doc.rect(offsetX, offsetY, W, H);
};

export const generateBulkTicketsPDF = async (
    tickets: any[],
    event: any,
    onProgress?: (progress: number) => void
) => {
    if (!tickets || tickets.length === 0 || !event) return null;

    const doc = new jsPDF({
        orientation: "portrait",
        unit: "mm",
        format: "a4",
        compress: true
    });

    // Sort a shallow copy by ticket_number so original array isn't mutated
    const sortedTickets = [...tickets].sort((a, b) => (a.ticket_number || 0) - (b.ticket_number || 0));

    // Build guaranteed distinct color themes for every category present
    const categoryThemeMap = buildCategoryThemeMap(
        sortedTickets.map((t) => t.category || "Standard")
    );

    // Preload clean event poster once for the entire batch
    const posterBase64 = event.image_url
        ? await getOverlayedImage(event.image_url, 400, 400, [0, 0, 0], 0)
        : null;

    // A4 Portrait (210 mm x 297 mm) -> 2 columns x 4 rows = 8 tickets per page
    const pageWidth = 210;
    const pageHeight = 297;
    const cols = 2;
    const rows = 4;
    const perPage = cols * rows; // 8 tickets per page

    const ticketW = 95;
    const ticketH = 66;
    const gapX = 6;
    const gapY = 5;
    const marginX = (pageWidth - (cols * ticketW + (cols - 1) * gapX)) / 2;   // 7 mm
    const marginY = (pageHeight - (rows * ticketH + (rows - 1) * gapY)) / 2;  // 9 mm

    for (let i = 0; i < sortedTickets.length; i++) {
        if (i % 8 === 0) {
            await new Promise((r) => setTimeout(r, 0)); // yield to UI
            if (onProgress) onProgress(Math.round((i / sortedTickets.length) * 100));
        }

        if (i > 0 && i % perPage === 0) {
            doc.addPage();
        }

        const posOnPage = i % perPage;
        const col = posOnPage % cols;
        const row = Math.floor(posOnPage / cols);

        const offsetX = marginX + col * (ticketW + gapX);
        const offsetY = marginY + row * (ticketH + gapY);

        const currentTicket = sortedTickets[i];
        const catKey = (currentTicket.category || "Standard").trim().toLowerCase();
        const theme = categoryThemeMap.get(catKey) || getCategoryColor(catKey);

        await drawTicketOnDoc(doc, offsetX, offsetY, currentTicket, event, posterBase64, theme);
    }

    if (onProgress) onProgress(100);
    return doc;
};

export const downloadBulkTicketsPDF = async (tickets: any[], event: any) => {
    const doc = await generateBulkTicketsPDF(tickets, event);
    if (doc) {
        doc.save(`Tickets_Tous_${event.title.replace(/\s+/g, "_")}.pdf`);
    }
};
