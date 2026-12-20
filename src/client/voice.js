'use strict';

function stopVoice() {
  const recognition = listening;
  listening = null;
  recognition?.abort();
  window.speechSynthesis?.cancel();
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    listening?.discard();
    window.speechSynthesis?.cancel();
  }
});

function speakReply(message) {
  if (!readAloud || !window.speechSynthesis || document.hidden) return;
  window.speechSynthesis.cancel();
  const speech = new SpeechSynthesisUtterance(message);
  speech.lang = 'vi-VN';
  window.speechSynthesis.speak(speech);
}

function voiceControls() {
  return `<button type="button" class="secondary" id="assistant-mic" aria-label="Nhập bằng giọng nói" aria-pressed="false">
    ${Icons('mic')}<span>Micro</span></button>`;
}

function bindVoice(input) {
  const mic = $('assistant-mic');
  const status = $('voice-status');
  const read = $('assistant-read');
  read.checked = readAloud;
  read.disabled = !window.speechSynthesis;
  read.onchange = () => {
    readAloud = read.checked;
    if (!readAloud) window.speechSynthesis.cancel();
  };
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    mic.disabled = true;
    status.textContent = 'Trình duyệt này chưa hỗ trợ nhận dạng giọng nói. Bạn có thể gõ lệnh hoặc thử Chrome.';
    return;
  }
  mic.onclick = () => {
    if (listening) {
      listening.stop();
      return;
    }
    stopVoice();
    let session;
    try { session = new Recognition(); }
    catch { status.textContent = 'Không thể mở micro. Bạn có thể nhập tay.'; return; }
    listening = session;
    session.lang = 'vi-VN';
    session.interimResults = true;
    session.continuous = false;
    const original = input.value;
    let transcript = '';
    let failure = '';
    function finish() {
      if (listening !== session) return;
      listening = null;
      mic.setAttribute('aria-pressed','false');
      mic.querySelector('span').textContent = 'Micro';
      input.readOnly = false;
      $('assistant-send').disabled = false;
      input.value = failure || !transcript ? original : transcript;
      status.textContent = failure || (transcript ? 'Kiểm tra lời vừa nhận rồi nhấn Gửi.' : 'Chưa nghe rõ. Nhấn micro để thử lại.');
      input.focus();
    }
    session.onresult = event => {
      if (listening !== session) return;
      transcript = Array.from(event.results, result => result[0].transcript).join(' ').trim();
      if (transcript.length > input.maxLength) failure = 'Câu lệnh quá dài. Hãy nói ngắn hơn.';
      if (!failure) input.value = transcript;
    };
    session.onerror = event => {
      failure = ({
        'not-allowed':'Hãy cấp quyền micro cho trang trong cài đặt trình duyệt.',
        'audio-capture':'Không tìm thấy micro khả dụng.',
        'network':'Dịch vụ giọng nói mất kết nối. Bạn có thể nhập tay.',
        'no-speech':'Chưa nghe rõ. Nhấn micro để thử lại.'
      })[event.error] || 'Chưa nhận được lời nói. Hãy thử lại hoặc nhập tay.';
      finish();
    };
    session.onend = finish;
    session.discard = () => {
      failure = 'Đã ngừng nghe khi bạn rời trang.';
      finish();
      session.abort();
    };
    mic.setAttribute('aria-pressed','true');
    mic.querySelector('span').textContent = 'Dừng';
    input.readOnly = true;
    $('assistant-send').disabled = true;
    status.textContent = 'Đang nghe tiếng Việt…';
    try { session.start(); }
    catch { failure = 'Chưa mở được micro. Kiểm tra quyền truy cập.'; finish(); }
  };
}
