document.addEventListener('DOMContentLoaded', () => {
  // Service Worker Kaydı
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // 1. Masaüstü / Mobil Cihaz Ayrımı
  const isMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
                   (navigator.maxTouchPoints > 1 && window.innerWidth <= 900);

  const desktopView = document.getElementById('desktop-view');
  const mobileView = document.getElementById('mobile-view');

  if (!isMobile) {
    desktopView.classList.remove('hidden');
    return; // Masaüstünde yalnızca form yazdırma ekranı çalışır
  }
  mobileView.classList.remove('hidden');

  // DOM Elemanları
  const video = document.getElementById('video');
  const overlay = document.getElementById('overlay');
  const overlayCtx = overlay.getContext('2d');
  const statusBanner = document.getElementById('status-banner');
  const stepBadge = document.getElementById('step-badge');
  const stepText = document.getElementById('step-text');
  const threeStepCheck = document.getElementById('threeStepCheck');
  const btnCamera = document.getElementById('btn-camera');
  const btnTorch = document.getElementById('btn-torch');
  const torchMsg = document.getElementById('torch-msg');
  const cameraPanel = document.getElementById('camera-panel');

  const successPopup = document.getElementById('success-popup');
  const blockingModal = document.getElementById('blocking-modal');
  const blockingModalText = document.getElementById('blocking-modal-text');
  const btnCloseBlocking = document.getElementById('btn-close-blocking');

  let activeTab = 'tab-key';
  let stream = null;
  let torchOn = false;
  let scanTimer = null;
  let isPaused = false;
  let orientationLockUntil = 0;
  let lastScannedStudentNo = null;

  // Üç aşamalı doğrulama durumu
  let matchBuffer = [];

  // 2. Sekme Geçişleri
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;

      // Cevap anahtarı kayıtlı değilken Öğrenci Tara sekmesine geçilirse zorunlu kırmızı uyarı göster
      if (target === 'tab-scan' && !Storage.getAnswerKey()) {
        showBlockingModal(
          'Cevap anahtarı kaydedilmeden öğrenci formu okutulamaz! Lütfen önce Anahtar sekmesinden 000000000 numaralı formu okutun.'
        );
        return;
      }

      activeTab = target;
      matchBuffer = [];
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
      btn.classList.add('active');
      document.getElementById(target).classList.add('active');

      // Sonuçlar sekmesinde kamerayı gizle, diğer iki sekmede göster
      cameraPanel.classList.toggle('hidden', target === 'tab-results');
      if (target === 'tab-results') renderResultsTab();
    });
  });

  // 3. Uyarı ve Başarı Pop-up Yardımcıları
  function showSuccessPopup(message) {
    successPopup.textContent = message;
    successPopup.classList.remove('hidden');
    clearTimeout(successPopup._t);
    successPopup._t = setTimeout(() => successPopup.classList.add('hidden'), 3200);
  }

  function showBlockingModal(message) {
    isPaused = true;
    blockingModalText.textContent = message;
    blockingModal.classList.remove('hidden');
  }

  btnCloseBlocking.addEventListener('click', () => {
    blockingModal.classList.add('hidden');
    isPaused = false;
  });

  function showStepBadge(stepLabel) {
    stepText.textContent = stepLabel;
    stepBadge.classList.remove('hidden');
    clearTimeout(stepBadge._t);
    stepBadge._t = setTimeout(() => stepBadge.classList.add('hidden'), 1000);
  }

  // 4. Kamera ve Fener Kontrolü
  btnCamera.addEventListener('click', async () => {
    if (stream) {
      stopCamera();
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 }
        },
        audio: false
      });
      video.srcObject = stream;
      await video.play();
      btnCamera.textContent = 'Kamerayı Kapat';
      statusBanner.textContent = 'Kamera aktif. Formu kadraja hizalayın...';
      startAutoScanLoop();
    } catch (err) {
      statusBanner.textContent = 'Kamera izni verilmedi veya cihaz kamerası açılamadı.';
    }
  });

  function stopCamera() {
    clearInterval(scanTimer);
    if (stream) {
      stream.getTracks().forEach((t) => t.stop());
      stream = null;
    }
    torchOn = false;
    btnCamera.textContent = 'Kamerayı Aç';
    btnTorch.textContent = 'Feneri Aç';
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);
    statusBanner.textContent = 'Kamera kapatıldı.';
  }

  btnTorch.addEventListener('click', async () => {
    if (!stream) {
      torchMsg.textContent = 'Feneri kullanmak için önce kamerayı açmalısınız.';
      torchMsg.classList.remove('hidden');
      return;
    }
    const track = stream.getVideoTracks()[0];
    const caps = track.getCapabilities ? track.getCapabilities() : {};
    if (!caps.torch) {
      torchMsg.textContent = 'Bu cihaz veya tarayıcı kamera feneri kontrolünü desteklemiyor.';
      torchMsg.classList.remove('hidden');
      return;
    }
    try {
      torchOn = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: torchOn }] });
      btnTorch.textContent = torchOn ? 'Feneri Kapat' : 'Feneri Aç';
      torchMsg.classList.add('hidden');
    } catch {
      torchMsg.textContent = 'Fener durumu değiştirilemedi.';
      torchMsg.classList.remove('hidden');
    }
  });

  // 5. Otomatik Tarama Döngüsü (Butona basmadan çalışır)
  function startAutoScanLoop() {
    clearInterval(scanTimer);
    scanTimer = setInterval(() => {
      if (!stream || isPaused || activeTab === 'tab-results') return;

      // Öğrenci sekmesinde anahtar silindiyse taramayı engelle
      if (activeTab === 'tab-scan' && !Storage.getAnswerKey()) {
        showBlockingModal('Cevap anahtarı kayıtlı değil! Önce Anahtar sekmesinden cevap anahtarını tanımlayın.');
        return;
      }

      const result = OMR.processFrame(video);
      drawOverlay(result);

      const now = Date.now();
      if (result.status === 'wrong_orientation') {
        matchBuffer = [];
        orientationLockUntil = now + 2000; // En az 2 saniye ekranda kalır
        statusBanner.textContent = result.message;
        return;
      }

      if (now < orientationLockUntil) return;

      if (result.status !== 'success') {
        statusBanner.textContent = result.message || 'Form bekleniyor...';
        return;
      }

      handleSuccessfulFrameRead(result);
    }, 380);
  }

  function drawOverlay(result) {
    if (!video.videoWidth) return;
    overlay.width = video.clientWidth;
    overlay.height = video.clientHeight;
    overlayCtx.clearRect(0, 0, overlay.width, overlay.height);

    if (!result.corners) return;
    const sx = overlay.width / (video.videoWidth * result.scale);
    const sy = overlay.height / (video.videoHeight * result.scale);

    const pts = [result.corners.tl, result.corners.tr, result.corners.br, result.corners.bl];
    overlayCtx.strokeStyle = '#22c55e';
    overlayCtx.lineWidth = 3;
    overlayCtx.beginPath();
    pts.forEach((p, idx) => {
      const x = p.cx * sx;
      const y = p.cy * sy;
      if (idx === 0) overlayCtx.moveTo(x, y);
      else overlayCtx.lineTo(x, y);
    });
    overlayCtx.closePath();
    overlayCtx.stroke();
  }

  // 6. Üç Aşamalı Doğrulama ve Form Kaydı
  function handleSuccessfulFrameRead(read) {
    const signature = `${read.studentNo}|${read.answers.join(',')}`;

    if (threeStepCheck.checked) {
      if (matchBuffer.length > 0 && matchBuffer[0] !== signature) {
        // Ardışık okumalar farklıysa doğrulamayı sıfırla
        matchBuffer = [signature];
        statusBanner.textContent = 'Okuma farkı algılandı, doğrulama yeniden başlatıldı (1/3)...';
        showStepBadge('1/3');
        return;
      }

      matchBuffer.push(signature);

      if (matchBuffer.length === 1) {
        statusBanner.textContent = 'İlk okuma doğrulandı (1/3)...';
        showStepBadge('1/3');
        return;
      }
      if (matchBuffer.length === 2) {
        statusBanner.textContent = 'İkinci okuma doğrulandı (2/3)...';
        showStepBadge('2/3');
        return;
      }
      // 3/3 eşleşti -> tamamla
      matchBuffer = [];
    }

    finalizeRead(read);
  }

  function finalizeRead(read) {
    if (activeTab === 'tab-key') {
      if (read.studentNo !== '000000000') {
        statusBanner.textContent = `Okunan numara (${read.studentNo}) cevap anahtarı değil! Anahtar için 000000000 kodlanmalıdır.`;
        return;
      }
      Storage.saveAnswerKey(read.answers);
      renderKeyTab();
      statusBanner.textContent = 'Cevap anahtarı kaydedildi.';
      showSuccessPopup('Cevap anahtarı başarıyla okundu ve kaydedildi!');
      return;
    }

    if (activeTab === 'tab-scan') {
      if (read.studentNo === '000000000') {
        statusBanner.textContent = '000000000 numaralı form yalnızca cevap anahtarı içindir!';
        return;
      }
      const key = Storage.getAnswerKey();
      if (!key) {
        showBlockingModal('Cevap anahtarı kaydedilmeden öğrenci formu okutulamaz!');
        return;
      }

      const evaluation = Storage.evaluateStudent(read.studentNo, read.answers, key);
      Storage.saveResult(evaluation);
      lastScannedStudentNo = evaluation.studentNo;
      renderStudentEvaluation(evaluation);
      renderResultsTab();

      statusBanner.textContent = `Okuma tamamlandı: ${evaluation.studentNo}`;
      showSuccessPopup(`Okuma tamamlandı • Öğrenci: ${evaluation.studentNo} • Puan: ${evaluation.score}`);
    }
  }

  // 7. Arayüz Güncelleme Fonksiyonları
  function renderKeyTab() {
    const key = Storage.getAnswerKey();
    const emptyEl = document.getElementById('key-empty');
    const detailsEl = document.getElementById('key-details');
    const gridEl = document.getElementById('key-grid');

    if (!key) {
      emptyEl.classList.remove('hidden');
      detailsEl.classList.add('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    detailsEl.classList.remove('hidden');
    gridEl.innerHTML = key
      .map((ans, i) => `<div class="q-card">${i + 1}. soru<small>${ans || 'BOŞ'}</small></div>`)
      .join('');
  }

  document.getElementById('btn-delete-key').addEventListener('click', () => {
    Storage.deleteAnswerKey();
    matchBuffer = [];
    renderKeyTab();
    showSuccessPopup('Cevap anahtarı silindi. Yeni anahtar okutabilirsiniz.');
  });

  function renderStudentEvaluation(ev) {
    document.getElementById('last-scan-empty').classList.add('hidden');
    document.getElementById('last-scan-box').classList.remove('hidden');

    document.getElementById('student-meta').innerHTML = `
      <p><b>Öğrenci No:</b> ${ev.studentNo} • <b>Ad Soyad:</b> ${ev.studentName}</p>
      <p><b>Puan:</b> ${ev.score} / 100 (Doğru: ${ev.correct}, Yanlış: ${ev.wrong}, Boş: ${ev.empty})</p>
    `;

    // Kayıtlı olmayan öğrenci için elle ad-soyad giriş kutusu
    const manualBox = document.getElementById('manual-name-box');
    const manualInput = document.getElementById('manual-name-input');
    if (!ev.isRegistered) {
      manualInput.value = '';
      manualBox.classList.remove('hidden');
    } else {
      manualBox.classList.add('hidden');
    }

    const grid = document.getElementById('student-answer-grid');
    grid.innerHTML = ev.details
      .map((d) => `
        <div class="q-card ${d.status}">
          ${d.q}. ${d.student}
          <small>${d.label} (A:${d.key})</small>
        </div>
      `)
      .join('');
  }

  document.getElementById('btn-save-manual-name').addEventListener('click', () => {
    const val = document.getElementById('manual-name-input').value;
    if (!lastScannedStudentNo || !val.trim()) return;
    Storage.updateStudentName(lastScannedStudentNo, val);
    const updated = Storage.getResults().find((r) => r.studentNo === lastScannedStudentNo);
    if (updated) renderStudentEvaluation(updated);
    renderResultsTab();
    showSuccessPopup('Öğrenci adı kaydedildi.');
  });

  function renderResultsTab() {
    const results = Storage.getResults();
    const container = document.getElementById('results-list');

    if (results.length === 0) {
      container.innerHTML = '<p class="empty-state">Henüz kaydedilmiş sınav sonucu bulunmuyor.</p>';
      return;
    }

    container.innerHTML = results
      .map((r) => {
        const detailText = r.details
          .map((d) => `${d.q}:${d.student}(${d.label})`)
          .join(' | ');
        return `
          <div class="result-item">
            <div><b>${r.studentNo}</b> — ${r.studentName}</div>
            <div>Puan: <b>${r.score}</b> | Doğru: ${r.correct} • Yanlış: ${r.wrong} • Boş: ${r.empty}</div>
            <small class="muted-note">${detailText}</small>
          </div>
        `;
      })
      .join('');
  }

  // 8. Türkçe Karakter Destekli CSV Dışa Aktarma ve Onaylı Silme
  document.getElementById('btn-export-csv').addEventListener('click', () => {
    const results = Storage.getResults();
    if (results.length === 0) {
      showSuccessPopup('Dışa aktarılacak kayıt bulunamadı.');
      return;
    }

    const qHeaders = Array.from({ length: 25 }, (_, i) => `Soru ${i + 1}`);
    const header = ['Öğrenci No', 'Adı Soyadı', 'Puan', 'Doğru', 'Yanlış', 'Boş', ...qHeaders].join(';');

    const rows = results.map((r) => {
      const qCols = r.details.map((d) => `${d.student} (${d.label})`);
      return [r.studentNo, `"${r.studentName}"`, r.score, r.correct, r.wrong, r.empty, ...qCols].join(';');
    });

    // UTF-8 BOM (\uFEFF) Excel'de Türkçe karakterlerin (ş, ğ, ü, ö, ç, İ) bozulmasını önler
    const csvContent = '\uFEFF' + [header, ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const a = document.createElement('a');
    a.href = url;
    a.download = 'sinav_sonuclari.csv';
    a.click();
    URL.revokeObjectURL(url);
  });

  document.getElementById('btn-clear-results').addEventListener('click', () => {
    if (!confirm('Tüm öğrenci sınav sonuçları silinecek (cevap anahtarı korunacak). Onaylıyor musunuz?')) {
      return;
    }
    Storage.clearResultsOnly();
    renderResultsTab();
    showSuccessPopup('Tüm öğrenci sonuçları silindi; cevap anahtarı korundu.');
  });

  // İlk Açılış Yüklemeleri
  renderKeyTab();
  renderResultsTab();
});