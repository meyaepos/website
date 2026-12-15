// =========================================================================
// AdminTransfers — 模組拆分檔 Part 3/3 (admin-transfers-p3.js)
// 載入順序無關：自動合併至 window.AdminTransfers
// =========================================================================
window.AdminTransfers = Object.assign(window.AdminTransfers || {}, {
  quickConfirmByScannedSku: async function(normSku) {
    const candidates = this.transfers
      .filter(t => t.status === '待下架確認' && this._normalizeCode(t.productId) === normSku)
      .sort((a, b) => (a.type === '門市急調支援' ? 0 : 1) - (b.type === '門市急調支援' ? 0 : 1));

    if (candidates.length === 0) {
      if (window.ScannerEngine) ScannerEngine.feedback('error');
      alert(`目前沒有商品 [${normSku}] 的待下架確認調撥單。`);
      return;
    }

    if (window.ScannerEngine) ScannerEngine.feedback('ok');
    await this.confirmTransfer(candidates[0], normSku);
  },

  confirmTransfer: async function(tr, scannedCode) {
    const desc = [
      `確定完成此筆調撥交接嗎？`,
      `• 單號：${tr.transferId}（${tr.type}）`,
      `• 商品：[${tr.productId}] ${tr.name} × ${tr.qty} 件`,
      `• 方向：${tr.fromLocation} ➔ ${tr.toLocation}`,
      tr.relatedOrderId ? `• 關聯倉庫訂單：${tr.relatedOrderId}（完成後將自動轉鎖入倉庫預扣）` : ''
    ].filter(Boolean).join('\n');

    if (!confirm(desc)) return;
    try {
      const json = await AdminCore.apiPost('confirmTransferReceipt', {
        transferId: tr.transferId,
        scannedCode: scannedCode || ''
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '調撥交接完成，雙方據點庫存已更新！'));
      if (window.AdminInventory) await AdminInventory.loadOverview();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 確認交接失敗：' + err.message);
    }
  },

  cancelTransfer: async function(tr) {
    const reason = prompt(`確定取消調撥單 [${tr.transferId}] 並釋放「${tr.fromLocation}」已鎖定之預扣庫存嗎？\n取消原因（選填）：`);
    if (reason === null) return;
    try {
      const json = await AdminCore.apiPost('cancelTransferRequest', {
        transferId: tr.transferId,
        reason: reason
      });
      if (json.status !== 'success') { if (AdminCore.handleAuthFailure(json.message)) return; throw new Error(json.message); }
      alert('✅ ' + (json.message || '調撥單已取消並釋放來源鎖定庫存'));
      if (window.AdminInventory) await AdminInventory.loadOverview();
      await this.loadOverview();
    } catch (err) {
      alert('❌ 取消調撥失敗：' + err.message);
    }
  }
});
