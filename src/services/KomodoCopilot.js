/**
 * KomodoCopilot.js
 * 
 * Camada de serviço de Inteligência Artificial para atuar como Copiloto.
 * Refatorado na Fase 2 para delegar a comunicação HTTP à Factory (AiProviderAdapter).
 */
class KomodoCopilot {
  constructor() {
    this.contextFiles = [];
    this.recognition = null;
  }

  startVoice(inputId, statusId) {
    if (!('webkitSpeechRecognition' in window) && !('SpeechRecognition' in window)) {
      alert('Seu navegador não suporta reconhecimento de voz.');
      return;
    }
    
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    this.recognition = new Speech();
    this.recognition.lang = 'pt-BR';
    this.recognition.interimResults = false;
    this.recognition.maxAlternatives = 1;

    const btn = event ? event.currentTarget : null;
    if (btn) btn.classList.add('recording');
    
    if (statusId) {
      const s = document.getElementById(statusId);
      if (s) s.textContent = 'Ouvindo...';
    }

    this.recognition.onresult = (e) => {
      const res = e.results[0][0].transcript;
      const target = document.getElementById(inputId);
      
      if (inputId === 'chat-input') {
        if (target) target.value = res;
        this.sendChatMessage(res);
      } else {
        if (target) {
          target.value = res;
          target.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }
    };

    this.recognition.onend = () => {
      if (btn) btn.classList.remove('recording');
      if (statusId) {
        const s = document.getElementById(statusId);
        if (s) s.textContent = '';
      }
    };

    this.recognition.start();
  }

  async sendChatMessage(manualText = null) {
    const input = document.getElementById('chat-input');
    const text = manualText || (input ? input.value.trim() : '');
    if (!text) return;

    if (input && !manualText) input.value = '';
    
    this._appendMsg(text, 'user');

    const loaderId = 'loader_' + Date.now();
    this._appendMsg('<div class="chat-loader"><span></span><span></span><span></span></div>', 'bot', loaderId);

    try {
      const systemPrompt = "Você é o Guardião Komodo, IA de segurança e gestão de acesso. Responda de forma concisa, direta e humana, em português. Situação da visita sempre por extenso (Agendado, Aguardando, Concluído, Em atendimento, Cancelado ou Faltou) e tipo como Online ou Presencial; nunca cite código numérico de status (nada de \"status 0/2\"), nome de campo interno nem \"módulo empresarial/residencial/clínica\" (se precisar da área, diga \"área empresarial\", \"área residencial\" ou \"área clínica\"). Visita Concluído é visita realizada: havendo visita da pessoa citada, nunca diga que não há visitas dela. SE o usuário pedir para CADASTRAR, REGISTRAR ou INSERIR, responda APENAS com um JSON neste formato exato (sem formatação markdown): {\"action\": \"CADASTRO\", \"data\": {\"nome\": \"...\", \"doc\": \"...\", \"placa\": \"...\", \"cor\": \"...\"}}. Caso contrário, responda normalmente em texto livre.";

      // [REFATORAÇÃO FASE 2] Usando a Factory em vez de fetch hardcoded
      const aiEngine = window.AiProviderFactory.getProvider();
      
      let response = "";
      if (this.contextFiles.length > 0) {
          // Extrai o base64 (vamos assumir que a imagem 0 é usada)
          const base64 = this.contextFiles[0].data;
          this.contextFiles = [];
          response = await aiEngine.analyzeImage(base64, systemPrompt + " IMAGEM EM ANEXO. APLIQUE OCR E CHAT.");
      } else {
          // Busca vetorial no histórico (best-effort, com timeout): o resultado entra como
          // contexto na pergunta; se a busca estiver desligada ou falhar, o chat segue sem ela.
          const history = await this._historyContext(text);
          response = await aiEngine.chat(systemPrompt, history ? text + '\n' + history : text);
      }

      const loader = document.getElementById(loaderId);
      let cleanResponse = response.replace(/```json/gi, '').replace(/```/g, '').trim();
      
      let parsed = null;
      try {
        if (cleanResponse.startsWith('{') && cleanResponse.includes('"action"')) {
          parsed = JSON.parse(cleanResponse);
        }
      } catch(e) {}
      
      if (parsed && parsed.action === 'CADASTRO') {
        if (loader) this._renderMd(loader, "Entendido! Abrindo formulário de cadastro com os dados pré-preenchidos.");
        // Na Fase 3 será emitido um evento via EventBus
        if (typeof window.fillFormWithAI === 'function') {
           window.fillFormWithAI(parsed.data);
        } else {
           alert("Função de auto-preenchimento não encontrada na tela atual.");
        }
      } else {
        if (loader) this._renderMd(loader, this._humanize(response));
      }
    } catch (e) {
      const loader = document.getElementById(loaderId);
      if (loader) loader.textContent = String(e.message || 'Assistente de IA indisponível no momento.');
    }
  }

  // Busca vetorial no histórico de visitas (via AiProviderAdapter.semanticSearch).
  // Best-effort: timeout de 5 s, qualquer erro devolve null e o chat segue sem o contexto.
  // O servidor só devolve campos operacionais (módulo/data/hora/status); nada de PII.
  async _historyContext(text) {
    try {
      const aiEngine = window.AiProviderFactory.getProvider();
      if (typeof aiEngine.semanticSearch !== 'function') return null;
      const rows = await Promise.race([
        aiEngine.semanticSearch(text),
        new Promise((r) => setTimeout(() => r(null), 5000)),
      ]);
      if (!Array.isArray(rows) || !rows.length) return null;
      // Contexto já humano (situação/tipo por extenso, data BR): o modelo não tem
      // código interno p/ despejar na resposta ("status 2", "módulo empresarial").
      const lines = rows.map((r) => {
        const data = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(r.data || ''));
        const quando = [data ? `${data[3]}/${data[2]}/${data[1]}` : r.data, r.hora ? 'às ' + r.hora : null]
          .filter(Boolean).join(' ');
        const tipo = r.atendimento_tipo === 'online' ? 'Online'
          : r.atendimento_tipo === 'presencial' ? 'Presencial' : null;
        return ['visita', quando, KomodoCopilot.STATUS_LABEL[Number(r.status)] || null, tipo]
          .filter(Boolean).join(', ');
      });
      return '<historico>' + lines.join(' | ') + '</historico>';
    } catch (e) { return null; }
  }

  // Rede de segurança na exibição: código interno que escapar do modelo vira texto
  // humano ("status 0/2" -> "status Agendado/Concluído"; "módulo empresarial" ->
  // "área empresarial"). Não roda no JSON de CADASTRO (parseado antes daqui).
  _humanize(text) {
    let s = String(text == null ? '' : text);
    s = s.replace(/\bstatusLabel\b/g, 'status');
    s = s.replace(/\batendimento_tipo\b\s*[:=]?\s*"?(online|presencial)\b"?/gi,
      (_, t) => 'atendimento ' + (t.toLowerCase() === 'online' ? 'Online' : 'Presencial'));
    s = s.replace(/\b(atendimento|tipo)\s+(online|presencial)\b/gi,
      (_, k, t) => k.toLowerCase() + ' ' + (t.toLowerCase() === 'online' ? 'Online' : 'Presencial'));
    s = s.replace(/\bm[óo]dulo\b\s*[:=]?\s*"?(empresarial|residencial|cl[íi]nica)\b"?/gi,
      (_, m) => 'área ' + m.toLowerCase().replace('clinica', 'clínica'));
    s = s.replace(/\bstatus\b\s*[:#]?\s*([0-5](?:\s*\/\s*[0-5])+)\b/gi,
      (_, list) => 'status ' + list.split('/').map((x) => KomodoCopilot.STATUS_LABEL[Number(x.trim())]).join('/'));
    s = s.replace(/\bstatus\b\s*[:#]?\s*([0-5])\b/gi,
      (_, n) => 'status ' + KomodoCopilot.STATUS_LABEL[Number(n)]);
    s = s.replace(/\bem_acompanhamento\b/gi, 'em acompanhamento');
    s = s.replace(/\bsem_modulo\b/gi, 'sem área definida');
    return s;
  }

  _appendMsg(content, sender, id = null) {
    const chatMsgs = document.getElementById('chat-messages');
    if (!chatMsgs) return;
    const div = document.createElement('div');
    div.className = 'chat-msg ' + sender;
    if (id) div.id = id;
    if (content === '<div class="chat-loader"><span></span><span></span><span></span></div>') {
      const loader = document.createElement('div');
      loader.className = 'chat-loader';
      for (let i = 0; i < 3; i++) loader.appendChild(document.createElement('span'));
      div.appendChild(loader);
    } else {
      div.textContent = String(content == null ? '' : content);
    }
    chatMsgs.appendChild(div);
    chatMsgs.scrollTop = chatMsgs.scrollHeight;
  }

  _renderMd(message, text) {
    if (!message) return;
    const source = String(text == null ? '' : text);
    const pattern = /\*\*(.+?)\*\*|\*(.+?)\*|\n/g;
    let cursor = 0;
    let match;
    message.replaceChildren();

    while ((match = pattern.exec(source)) !== null) {
      if (match.index > cursor) {
        message.appendChild(document.createTextNode(source.slice(cursor, match.index)));
      }
      if (match[0] === '\n') {
        message.appendChild(document.createElement('br'));
      } else {
        const element = document.createElement(match[1] !== undefined ? 'strong' : 'em');
        element.textContent = match[1] !== undefined ? match[1] : match[2];
        message.appendChild(element);
      }
      cursor = pattern.lastIndex;
    }
    if (cursor < source.length) {
      message.appendChild(document.createTextNode(source.slice(cursor)));
    }
  }
  _formatMd(text) {
    const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
    let html = String(text == null ? '' : text).replace(/[&<>"']/g, character => entities[character]);
    html = html.replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/\*(.*?)\*/g, '<em>$1</em>');
    html = html.replace(/\n/g, '<br>');
    return html;
  }
}

KomodoCopilot.STATUS_LABEL = { 0: 'Agendado', 1: 'Aguardando', 2: 'Concluído', 3: 'Em atendimento', 4: 'Cancelado', 5: 'Faltou' };

window.komodoCopilot = new KomodoCopilot();
window.startVoice = (inputId, statusId) => window.komodoCopilot.startVoice(inputId, statusId);
window.sendChatMessage = () => window.komodoCopilot.sendChatMessage();
