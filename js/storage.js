const Storage = (() => {
  const KEY_STORAGE = 'omr_answer_key_v1';
  const RESULTS_STORAGE = 'omr_student_results_v1';

  // Şartnamedeki 5 öğrenci + 6. öğrenci olarak kendi kaydınız
  // NOT: "KENDI_OGRENCI_NUMARANIZ" alanını teslim etmeden önce kendi 9 haneli numaranızla güncelleyin.
  const REGISTERED_STUDENTS = {
    '234442001': 'Halil Arslan',
    '234442003': 'Elif Karaca',
    '234442006': 'Mert Yıldırım',
    '234442007': 'Zeynep Aydın',
    '234442011': 'Kerem Demir',
    '254442003': 'Şuranur Yalçın' // <-- Kendi 9 haneli okul numaranız ve tam adınızla değiştirin
  };

  function getAnswerKey() {
    const raw = localStorage.getItem(KEY_STORAGE);
    return raw ? JSON.parse(raw) : null;
  }

  function saveAnswerKey(answers) {
    // answers: 25 elemanlı dizi (Örn: ['A', 'C', null, ...])
    localStorage.setItem(KEY_STORAGE, JSON.stringify(answers));
  }

  function deleteAnswerKey() {
    localStorage.removeItem(KEY_STORAGE);
  }

  function getResults() {
    const raw = localStorage.getItem(RESULTS_STORAGE);
    return raw ? JSON.parse(raw) : [];
  }

  function saveResult(record) {
    const list = getResults();
    // Aynı öğrenci tekrar okutulursa kaydını günceller, yoksa başa ekler
    const idx = list.findIndex((item) => item.studentNo === record.studentNo);
    if (idx >= 0) list[idx] = record;
    else list.unshift(record);
    localStorage.setItem(RESULTS_STORAGE, JSON.stringify(list));
  }

  function updateStudentName(studentNo, fullName) {
    const list = getResults();
    const idx = list.findIndex((item) => item.studentNo === studentNo);
    if (idx >= 0) {
      list[idx].studentName = fullName.trim() || 'Sistemde bulunamadı';
      list[idx].isRegistered = Boolean(fullName.trim());
      localStorage.setItem(RESULTS_STORAGE, JSON.stringify(list));
    }
  }

  function clearResultsOnly() {
    // Cevap anahtarına dokunmadan sadece sonuçları siler
    localStorage.removeItem(RESULTS_STORAGE);
  }

  // Öğrenci cevaplarını cevap anahtarıyla karşılaştırıp puanlar
  function evaluateStudent(studentNo, studentAnswers, answerKey) {
    let correct = 0;
    let wrong = 0;
    let empty = 0;
    let activeQuestionCount = 0;

    const details = answerKey.map((keyOpt, index) => {
      const stu = studentAnswers[index]; // null | 'A'..'E' | 'MULTIPLE'

      // Cevap anahtarında boş bırakılan soru toplam soru sayısına dahil edilmez
      if (!keyOpt) {
        return { q: index + 1, student: stu || '-', key: '-', status: 'ignored', label: 'Kapsam Dışı' };
      }

      activeQuestionCount++;

      if (!stu) {
        empty++;
        return { q: index + 1, student: 'BOŞ', key: keyOpt, status: 'empty', label: 'Boş' };
      }

      if (stu === 'MULTIPLE') {
        wrong++; // Mükerrer işaret yanlış sayılır, kart rengi sarı olur
        return { q: index + 1, student: 'MÜKERRER', key: keyOpt, status: 'duplicate', label: 'Yanlış' };
      }

      if (stu === keyOpt) {
        correct++;
        return { q: index + 1, student: stu, key: keyOpt, status: 'correct', label: 'Doğru' };
      } else {
        wrong++;
        return { q: index + 1, student: stu, key: keyOpt, status: 'wrong', label: 'Yanlış' };
      }
    });

    const score = activeQuestionCount > 0
      ? Math.round((correct / activeQuestionCount) * 100)
      : 0;

    const registeredName = REGISTERED_STUDENTS[studentNo] || null;

    return {
      studentNo,
      studentName: registeredName || 'Sistemde bulunamadı',
      isRegistered: Boolean(registeredName),
      score,
      correct,
      wrong,
      empty,
      activeQuestionCount,
      details,
      timestamp: new Date().toLocaleString('tr-TR')
    };
  }

  return {
    getAnswerKey,
    saveAnswerKey,
    deleteAnswerKey,
    getResults,
    saveResult,
    updateStudentName,
    clearResultsOnly,
    evaluateStudent
  };
})();