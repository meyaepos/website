/**
 * 檔案路徑：/js/scanner-engine.js
 * 共用模組：純二維碼 (QR Code) 雙軌高速掃碼引擎（2D 掃描器免疫中文輸入法背景攔截 ＋ 手機鏡頭純 QR 加速 ＋ 音效震動回饋）
 *
 * 內建第一階段基礎資安防護：
 * 1. 嚴格輸入消毒：所有掃碼來源（鏡頭 / 2D 掃描器 / 手動輸入）皆經 NFKC 正規化、強制轉大寫純英數與長度上限截斷（64 字元），防範非法字元與腳本注入
 * 2. 零硬編碼機密與純 DOM 輸出：狀態訊息一律透過 textContent 呈現防 XSS，不含任何 Token、密碼或外部未授權連線
 * 3. 相機資源安全釋放：頁面關閉或切離時自動釋放鏡頭串流，避免裝置長期佔用
 */
window.ScannerEngine = {
  html5Scanner: null,
  isCameraRunning: false,
  onScanCallback: null,

  // 2D 藍牙 / USB 固定式掃描器高速輸入緩衝區
  hidBuffer: '',
  hidLastKeyTime: 0,
  hidBound: false,
  HID_MAX_INTERVAL_MS: 110,

  // 防止同一張 QR Code 在 1.5 秒內被鏡頭重複連掃
  lastScannedCode: '',
  lastScannedTime: 0,
  COOLDOWN_MS: 1500,
  MAX_CODE_LEN: 64,

  // 單例音效核心（避免連續撿貨超過 6 次後被瀏覽器靜音）
  audioCtx: null,

  /**
   * 綁定掃碼回呼函式，並啟動 2D 掃描器背景監聽（自動免疫中文輸入法）
   */
  init: function(callback) {
    this.onScanCallback = callback;
    if (!this.hidBound) {
      this._bindBluetoothHidListener();
      this._bindPageLifecycleCleanup();
      this.hidBound = true;
    }
  },

  /**
   * 統一掃碼正規化：全形轉半形 (NFKC) ➔ 強制大寫 ➔ 僅保留英文 A-Z、數字 0-9 與連字號 -
   */
  normalizeCode: function(rawText) {
    let s = String(rawText === null || rawText === undefined ? '' : rawText);
    if (typeof s.normalize === 'function') s = s.normalize('NFKC');
    const clean = s.toUpperCase().replace(/[^A-Z0-9\-]/g, '').trim();
    return clean.slice(0, this.MAX_CODE_LEN);
  },

  /**
   * 實體鍵位解譯：直接從 KeyboardEvent.code 還原英數字元，無視作業系統是否停在注音／中文輸入法
   */
  extractPhysicalKeyChar: function(e) {
    if (!e) return '';
    const code = String(e.code || '');

    const keyMatch = code.match(/^Key([A-Z])$/);
    if (keyMatch) return keyMatch[1];

    const digitMatch = code.match(/^Digit([0-9])$/);
    if (digitMatch) return digitMatch[1];

    const numpadMatch = code.match(/^Numpad([0-9])$/);
    if (numpadMatch) return numpadMatch[1];

    if (code === 'Minus' || code === 'NumpadSubtract') return '-';

    // 行動裝置部分虛擬鍵盤或舊式藍牙槍可能未填 e.code，回退至 e.key 並消毒
    if (e.key && e.key.length === 1 && !e.isComposing) {
      return this.normalizeCode(e.key);
    }
    return '';
  },

  _isEnterEvent: function(e) {
    if (!e) return false;
    return e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter';
  },

  /**
   * 偵測是否處於容易封鎖鏡頭權限的 App 內建瀏覽器（LINE / FB / IG）
   */
  isInAppBrowser: function() {
    const ua = navigator.userAgent || '';
    return /Line\/|FBAN|FBAV|Instagram/i.test(ua);
  },

  /**
   * 2D 掃描器背景監聽（店員免點輸入框即可連續刷 QR Code，且不受中文輸入法干擾）
   */
  _bindBluetoothHidListener: function() {
    document.addEventListener('keydown', e => {
      const tag = (e.target && e.target.tagName) ? e.target.tagName.toUpperCase() : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const now = Date.now();
      if (now - this.hidLastKeyTime > this.HID_MAX_INTERVAL_MS) {
        this.hidBuffer = '';
      }
      this.hidLastKeyTime = now;

      if (this._isEnterEvent(e)) {
        const code = this.normalizeCode(this.hidBuffer);
        this.hidBuffer = '';
        if (code.length >= 2) {
          e.preventDefault();
          this._emitCode(code, 'bluetooth');
        }
        return;
      }

      const ch = this.extractPhysicalKeyChar(e);
      if (ch) {
        this.hidBuffer = (this.hidBuffer + ch).slice(0, this.MAX_CODE_LEN);
      }
    });
  },

  /**
   * 為指定的掃碼輸入框掛載「自動轉大寫英數 ＋ 2D 掃描器防中文輸入法干擾」能力
   * 適用：手機作業區手動／刷槍輸入框、POS 收銀掃碼欄、盤點掃碼欄
   */
  attachScannerInput: function(inputEl, onSubmitCallback) {
    if (!inputEl || inputEl.dataset.scannerInputBound === '1') return;
    inputEl.dataset.scannerInputBound = '1';

    let burstBuffer = '';
    let lastTime = 0;
    let fastStreak = 0;

    inputEl.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const now = Date.now();
      const delta = now - lastTime;
      lastTime = now;

      if (this._isEnterEvent(e)) {
        // 若偵測為高速掃描器連發（即便停在中文輸入法組字中），優先採用實體鍵位解譯的純英數碼
        const candidate = (fastStreak >= 2 && burstBuffer.length >= 2)
          ? this.normalizeCode(burstBuffer)
          : this.normalizeCode(inputEl.value);

        burstBuffer = '';
        fastStreak = 0;

        if (candidate) {
          e.preventDefault();
          inputEl.value = candidate;
          if (typeof onSubmitCallback === 'function') {
            onSubmitCallback(candidate, 'manual');
          } else {
            this.submitManualCode(candidate);
          }
        }
        return;
      }

      if (delta > this.HID_MAX_INTERVAL_MS) {
        burstBuffer = '';
        fastStreak = 0;
      }

      const ch = this.extractPhysicalKeyChar(e);
      if (ch) {
        if (delta <= this.HID_MAX_INTERVAL_MS) fastStreak++;
        burstBuffer = (burstBuffer + ch).slice(0, this.MAX_CODE_LEN);
      }
    });

    // 非組字狀態下即時自動轉大寫純英數，人員手打也不會打進空白或小寫
    inputEl.addEventListener('input', e => {
      if (e.isComposing) return;
      const normalized = this.normalizeCode(inputEl.value);
      if (inputEl.value !== normalized) {
        inputEl.value = normalized;
      }
    });

    inputEl.addEventListener('compositionend', () => {
      const normalized = this.normalizeCode(inputEl.value);
      inputEl.value = normalized;
    });
  },

  _bindPageLifecycleCleanup: function() {
    window.addEventListener('pagehide', () => {
      if (this.isCameraRunning) this.stopCamera();
    });
  },

  /**
   * 啟動手機後置鏡頭（專注純 QR Code 高速對焦 ＋ 原生硬體加速）
   */
  startCamera: async function(containerId, statusElId) {
    if (this.isCameraRunning) return true;
    const statusEl = statusElId ? document.getElementById(statusElId) : null;

    if (typeof Html5Qrcode === 'undefined') {
      if (statusEl) statusEl.textContent = '❌ QR 掃碼套件尚未載入，請確認網路連線。';
      return false;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (statusEl) {
        statusEl.textContent = '⚠️ 目前瀏覽器不支援網頁相機功能，請改用 Chrome 或 Safari 開啟此頁面。';
      }
      return false;
    }

    try {
      if (statusEl) statusEl.textContent = '⏳ 正在啟動純 QR 高速鏡頭...';

      // 在建構子鎖定純 QR_CODE 與原生 BarcodeDetector，掃描幀率與準確率遠高於多格式混掃
      const ctorConfig = {
        verbose: false,
        experimentalFeatures: { useBarCodeDetectorIfSupported: true }
      };
      if (typeof Html5QrcodeSupportedFormats !== 'undefined') {
        ctorConfig.formatsToSupport = [Html5QrcodeSupportedFormats.QR_CODE];
      }

      this.html5Scanner = new Html5Qrcode(containerId, ctorConfig);

      const scanConfig = {
        fps: 15,
        aspectRatio: 1.0,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const minEdge = Math.min(viewfinderWidth, viewfinderHeight);
          const boxSize = Math.max(170, Math.min(280, Math.floor(minEdge * 0.72)));
          return { width: boxSize, height: boxSize };
        }
      };

      await this.html5Scanner.start(
        { facingMode: 'environment' },
        scanConfig,
        decodedText => {
          const clean = this.normalizeCode(decodedText);
          if (clean) this._emitCode(clean, 'camera');
        },
        () => {}
      );

      this.isCameraRunning = true;
      if (statusEl) {
        statusEl.textContent = '🟢 純 QR 鏡頭已就緒（自動轉大寫英數・對準貼紙二維碼即可秒讀）';
      }
      return true;
    } catch (err) {
      this.isCameraRunning = false;
      this.html5Scanner = null;
      if (statusEl) {
        statusEl.textContent = this._formatCameraError(err);
      }
      return false;
    }
  },

  /**
   * 將技術性相機錯誤轉為現場人員看得懂的中文排解引導
   */
  _formatCameraError: function(err) {
    const raw = String((err && err.message) || err || '');

    if (/NotAllowedError|Permission denied|PermissionDismissed/i.test(raw)) {
      if (this.isInAppBrowser()) {
        return '⚠️ LINE 內建瀏覽器會封鎖相機權限！請點右下角「⋮」➔「使用預設瀏覽器開啟（Chrome）」即可正常使用鏡頭。';
      }
      return '❌ 未取得相機權限：請點網址列左側設定圖示開啟「相機權限」，或至手機設定允許瀏覽器存取相機。';
    }

    if (/NotFoundError|DevicesNotFound/i.test(raw)) {
      return '❌ 偵測不到可用相機鏡頭，請改用 2D 掃描器或手動輸入。';
    }

    if (/NotReadableError|TrackStartError/i.test(raw)) {
      return '⚠️ 相機正被其他應用程式佔用中，請先關閉其他拍照 App 後再試。';
    }

    return '❌ 無法開啟相機：' + raw;
  },

  /**
   * 關閉手機鏡頭釋放資源
   */
  stopCamera: async function(statusElId) {
    if (!this.isCameraRunning || !this.html5Scanner) return;
    try {
      await this.html5Scanner.stop();
      await this.html5Scanner.clear();
    } catch (_) {}
    this.isCameraRunning = false;
    this.html5Scanner = null;
    const statusEl = statusElId ? document.getElementById(statusElId) : null;
    if (statusEl) statusEl.textContent = '🔵 鏡頭已關閉（2D 掃描器仍持續待命・自動轉大寫英數）';
  },

  /**
   * 手動輸入送出商品編號（同步自動轉大寫英數）
   */
  submitManualCode: function(code) {
    const clean = this.normalizeCode(code);
    if (!clean) return;
    this._emitCode(clean, 'manual');
  },

  _emitCode: function(code, source) {
    const clean = this.normalizeCode(code);
    if (!clean) return;

    const now = Date.now();
    if (source === 'camera' && clean === this.lastScannedCode && (now - this.lastScannedTime) < this.COOLDOWN_MS) {
      return;
    }
    this.lastScannedCode = clean;
    this.lastScannedTime = now;

    if (typeof this.onScanCallback === 'function') {
      this.onScanCallback(clean, source);
    }
  },

  _getAudioContext: function() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioCtx();
    }
    if (this.audioCtx.state === 'suspended') {
      this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  },

  /**
   * 現場作業音效與震動回饋（無需外部音檔，純 WebAudio 單例合成）
   * @param {'ok'|'error'|'complete'} type
   */
  feedback: function(type) {
    try {
      if (navigator.vibrate) {
        if (type === 'ok') navigator.vibrate(60);
        else if (type === 'complete') navigator.vibrate([80, 60, 120]);
        else navigator.vibrate([220, 80, 220]);
      }
    } catch (_) {}

    try {
      const ctx = this._getAudioContext();
      if (!ctx) return;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (type === 'ok') {
        osc.type = 'sine';
        osc.frequency.value = 1320;
        gain.gain.value = 0.12;
        osc.start();
        osc.stop(ctx.currentTime + 0.08);
      } else if (type === 'complete') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(880, ctx.currentTime);
        osc.frequency.setValueAtTime(1320, ctx.currentTime + 0.09);
        gain.gain.value = 0.14;
        osc.start();
        osc.stop(ctx.currentTime + 0.22);
      } else {
        osc.type = 'sawtooth';
        osc.frequency.value = 210;
        gain.gain.value = 0.16;
        osc.start();
        osc.stop(ctx.currentTime + 0.28);
      }
    } catch (_) {}
  }
};
