const OMR = (() => {
  // form.html üzerindeki milimetrik işaret ve baloncuk koordinatları
  const MARKERS_MM = {
    tl: { x: 17.5, y: 17.5 },
    tr: { x: 192.5, y: 17.5 },
    bl: { x: 17.5, y: 279.5 },
    br: { x: 192.5, y: 279.5 } // İçi boş daire
  };

  const workCanvas = document.createElement('canvas');
  const workCtx = workCanvas.getContext('2d', { willReadFrequently: true });

  // 1. Kamera karesini gri tonlamaya çevir ve Otsu eşiği hesapla
  function extractBinary(videoEl, maxDim = 640) {
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    if (!vw || !vh) return null;

    const scale = Math.min(1, maxDim / Math.max(vw, vh));
    const w = Math.round(vw * scale);
    const h = Math.round(vh * scale);

    workCanvas.width = w;
    workCanvas.height = h;
    workCtx.drawImage(videoEl, 0, 0, w, h);

    const img = workCtx.getImageData(0, 0, w, h);
    const data = img.data;
    const gray = new Uint8Array(w * h);
    const hist = new Int32Array(256);

    for (let i = 0, p = 0; i < data.length; i += 4, p++) {
      const g = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      gray[p] = g;
      hist[g]++;
    }

    // Otsu otomatik eşikleme
    const total = w * h;
    let sum = 0;
    for (let t = 0; t < 256; t++) sum += t * hist[t];

    let sumB = 0, wB = 0, maxVar = 0, threshold = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (wB === 0) continue;
      const wF = total - wB;
      if (wF === 0) break;
      sumB += t * hist[t];
      const mB = sumB / wB;
      const mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > maxVar) {
        maxVar = between;
        threshold = t;
      }
    }

    const bin = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      bin[i] = gray[i] < threshold ? 1 : 0; // 1 = siyah, 0 = beyaz
    }

    return { w, h, scale, gray, bin, threshold };
  }

  // 2. Bağlantılı bileşen analizi ile 3 içi boş kare + 1 içi boş daire tespiti
  function findCornerMarkers(bin, w, h) {
    const visited = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    const candidates = [];

    const minSize = Math.max(12, Math.round(Math.min(w, h) * 0.025));
    const maxSize = Math.round(Math.min(w, h) * 0.16);

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const start = y * w + x;
        if (bin[start] === 0 || visited[start]) continue;

        let top = 0;
        stack[top++] = start;
        visited[start] = 1;

        let minX = x, maxX = x, minY = y, maxY = y, area = 0;

        while (top > 0) {
          const idx = stack[--top];
          const cx = idx % w;
          const cy = (idx - cx) / w;
          area++;

          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const neighbors = [idx - 1, idx + 1, idx - w, idx + w];
          for (let n = 0; n < 4; n++) {
            const nb = neighbors[n];
            if (nb >= 0 && nb < w * h && bin[nb] === 1 && !visited[nb]) {
              visited[nb] = 1;
              stack[top++] = nb;
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        if (bw < minSize || bh < minSize || bw > maxSize || bh > maxSize) continue;

        const aspect = bw / bh;
        if (aspect < 0.72 || aspect > 1.38) continue;

        // İçi boş çerçeve kontrolü (merkez bölgesi beyaz olmalı)
        const cX0 = Math.round(minX + bw * 0.34);
        const cX1 = Math.round(maxX - bw * 0.34);
        const cY0 = Math.round(minY + bh * 0.34);
        const cY1 = Math.round(maxY - bh * 0.34);
        let centerBlack = 0, centerTotal = 0;
        for (let yy = cY0; yy <= cY1; yy++) {
          for (let xx = cX0; xx <= cX1; xx++) {
            centerTotal++;
            if (bin[yy * w + xx] === 1) centerBlack++;
          }
        }
        if (centerTotal === 0 || centerBlack / centerTotal > 0.25) continue;

        // Köşe doluluğu: Kare işaretlerin 4 köşesinde siyah piksel vardır, dairede yoktur
        let cornerHits = 0;
        const padX = Math.max(1, Math.round(bw * 0.12));
        const padY = Math.max(1, Math.round(bh * 0.12));
        const corners = [
          [minX + padX, minY + padY],
          [maxX - padX, minY + padY],
          [minX + padX, maxY - padY],
          [maxX - padX, maxY - padY]
        ];
        for (const [kx, ky] of corners) {
          if (bin[ky * w + kx] === 1) cornerHits++;
        }

        const fillRatio = area / (bw * bh);
        if (fillRatio < 0.25 || fillRatio > 0.72) continue;

        candidates.push({
          cx: (minX + maxX) / 2,
          cy: (minY + maxY) / 2,
          bw,
          bh,
          fillRatio,
          cornerHits,
          isCircle: cornerHits <= 1 && fillRatio < 0.50
        });
      }
    }

    if (candidates.length < 4) return null;

    // En tutarlı boyuta sahip 4 adayı seç
    candidates.sort((a, b) => (b.bw * b.bh) - (a.bw * a.bh));
    const top4 = candidates.slice(0, 4);

    const circles = top4.filter((c) => c.isCircle);
    let circleMarker;
    if (circles.length === 1) {
      circleMarker = circles[0];
    } else {
      // Yedek ayrım: En düşük köşe doluluğuna sahip adayı daire kabul et
      top4.sort((a, b) => (a.cornerHits + a.fillRatio) - (b.cornerHits + b.fillRatio));
      circleMarker = top4[0];
    }

    const squares = top4.filter((c) => c !== circleMarker);
    if (squares.length !== 3) return null;

    return { circle: circleMarker, squares };
  }

  // 3. Daire işaretine göre form yönünü kontrol et
  // İstenen yön: Kağıdın ÜST kenarı kameranın SOLUNA bakmalı (saat yönünün tersi 90°).
  // Bu konumda sağ alt köşedeki DAİRE işareti kadrajın SAĞ ÜST bölgesinde yer alır.
  function resolveOrientationAndCorners(markers) {
    const all = [...markers.squares, markers.circle];
    const midX = all.reduce((s, p) => s + p.cx, 0) / 4;
    const midY = all.reduce((s, p) => s + p.cy, 0) / 4;

    const c = markers.circle;
    const isRight = c.cx > midX;
    const isTop = c.cy < midY;

    if (!isRight || !isTop) {
      return {
        validOrientation: false,
        message: 'Form yanlış yönde! Kâğıdın ÜST KENARI kameranın SOLUNA bakacak şekilde çevirin.'
      };
    }

    // Daire sağ üstteyken diğer 3 karenin form koordinatlarındaki karşılıkları:
    // Kadraj Sol Üst -> Form Sağ Üst (tr)
    // Kadraj Sol Alt -> Form Sol Üst (tl)
    // Kadraj Sağ Alt -> Form Sol Alt (bl)
    // Kadraj Sağ Üst (Daire) -> Form Sağ Alt (br)
    const sq = markers.squares;
    const tlForm = sq.find((p) => p.cx < midX && p.cy > midY);
    const trForm = sq.find((p) => p.cx < midX && p.cy < midY);
    const blForm = sq.find((p) => p.cx > midX && p.cy > midY);

    if (!tlForm || !trForm || !blForm) {
      return {
        validOrientation: false,
        message: 'Köşe işaretleri hizalanamadı. Formu düz tutun.'
      };
    }

    return {
      validOrientation: true,
      corners: {
        tl: tlForm,
        tr: trForm,
        bl: blForm,
        br: c
      }
    };
  }

  // 4. Homografi Matrisi (Form mm -> Görüntü piksel koordinatı)
  function computeHomography(srcPts, dstPts) {
    const A = [];
    const B = [];
    for (let i = 0; i < 4; i++) {
      const { x, y } = srcPts[i];
      const { cx: u, cy: v } = dstPts[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
      B.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
      B.push(v);
    }

    // 8x8 Gauss eliminasyonu
    const n = 8;
    const M = A.map((row, i) => [...row, B[i]]);
    for (let col = 0; col < n; col++) {
      let pivot = col;
      for (let row = col + 1; row < n; row++) {
        if (Math.abs(M[row][col]) > Math.abs(M[pivot][col])) pivot = row;
      }
      [M[col], M[pivot]] = [M[pivot], M[col]];
      const div = M[col][col] || 1e-9;
      for (let j = col; j <= n; j++) M[col][j] /= div;
      for (let row = 0; row < n; row++) {
        if (row === col) continue;
        const factor = M[row][col];
        for (let j = col; j <= n; j++) M[row][j] -= factor * M[col][j];
      }
    }

    const h = M.map((r) => r[n]);
    return [...h, 1];
  }

  function mapPoint(H, xMm, yMm) {
    const denom = H[6] * xMm + H[7] * yMm + H[8];
    return {
      x: (H[0] * xMm + H[1] * yMm + H[2]) / denom,
      y: (H[3] * xMm + H[4] * yMm + H[5]) / denom
    };
  }

  // 5. Baloncuk iç doluluk oranı (kenar çizgisini dışarıda tutmak için iç yarıçap örneklemesi)
  function sampleBubbleFill(bin, w, h, H, centerXMm, centerYMm, radiusMm) {
    const center = mapPoint(H, centerXMm, centerYMm);
    const edge = mapPoint(H, centerXMm + radiusMm * 0.62, centerYMm);
    const rPx = Math.max(2, Math.round(Math.hypot(edge.x - center.x, edge.y - center.y)));

    const cx = Math.round(center.x);
    const cy = Math.round(center.y);
    let black = 0, total = 0;

    for (let dy = -rPx; dy <= rPx; dy++) {
      for (let dx = -rPx; dx <= rPx; dx++) {
        if (dx * dx + dy * dy > rPx * rPx) continue;
        const px = cx + dx;
        const py = cy + dy;
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        total++;
        if (bin[py * w + px] === 1) black++;
      }
    }
    return total > 0 ? black / total : 0;
  }

  // 6. Tam kare işleme akışı
  function processFrame(videoEl) {
    const frame = extractBinary(videoEl);
    if (!frame) return { status: 'no_frame' };

    const markers = findCornerMarkers(frame.bin, frame.w, frame.h);
    if (!markers) {
      return {
        status: 'searching',
        message: 'Dört köşe işareti aranıyor (3 kare + 1 daire)...'
      };
    }

    const oriented = resolveOrientationAndCorners(markers);
    if (!oriented.validOrientation) {
      return {
        status: 'wrong_orientation',
        message: oriented.message,
        markers
      };
    }

    const H = computeHomography(
      [MARKERS_MM.tl, MARKERS_MM.tr, MARKERS_MM.bl, MARKERS_MM.br],
      [oriented.corners.tl, oriented.corners.tr, oriented.corners.bl, oriented.corners.br]
    );

    const FILL_THRESHOLD = 0.42;

    // 9 Haneli Öğrenci Numarası Okuma (x = 60 + val*10, y = 62 + row*8, çap 7mm)
    let studentNo = '';
    for (let row = 0; row < 9; row++) {
      let bestVal = null;
      let bestFill = 0;
      let markedCount = 0;

      for (let val = 0; val < 10; val++) {
        const fill = sampleBubbleFill(frame.bin, frame.w, frame.h, H, 60 + val * 10, 62 + row * 8, 3.5);
        if (fill >= FILL_THRESHOLD) markedCount++;
        if (fill > bestFill) {
          bestFill = fill;
          bestVal = val;
        }
      }

      // Her hanede tam 1 rakam işaretli olmalı
      if (markedCount !== 1 || bestVal === null) {
        return {
          status: 'incomplete_read',
          message: 'Öğrenci numarası net okunamıyor. Formu sabit tutun.',
          corners: oriented.corners,
          scale: frame.scale
        };
      }
      studentNo += String(bestVal);
    }

    // 25 Soru Okuma (colStarts = [25, 82.5, 140], x = startX + 6 + o*9, y = 145 + row*13, çap 6.5mm)
    const options = ['A', 'B', 'C', 'D', 'E'];
    const colStarts = [25, 82.5, 140];
    const answers = [];

    for (let q = 0; q < 25; q++) {
      const col = Math.floor(q / 10);
      const row = q % 10;
      const startX = colStarts[col];
      const startY = 145 + row * 13;

      const marked = [];
      for (let o = 0; o < 5; o++) {
        const fill = sampleBubbleFill(frame.bin, frame.w, frame.h, H, startX + 6 + o * 9, startY, 3.25);
        if (fill >= FILL_THRESHOLD) {
          marked.push(options[o]);
        }
      }

      if (marked.length === 0) answers.push(null);
      else if (marked.length === 1) answers.push(marked[0]);
      else answers.push('MULTIPLE');
    }

    return {
      status: 'success',
      studentNo,
      answers,
      corners: oriented.corners,
      scale: frame.scale
    };
  }

  return { processFrame };
})();