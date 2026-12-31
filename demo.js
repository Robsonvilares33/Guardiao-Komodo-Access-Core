// Demonstração pública do Access Core (30/12/2026).
// Dados 100% fictícios e fixos nesta página: nenhuma chamada de rede
// e nenhum acesso a servidor ou banco. Recarregar volta ao início.
(function () {
  'use strict';

  // Portaria: autorizar visita muda o estado e o contador.
  var botoes = document.querySelectorAll('.autorizar');
  var aguardando = document.getElementById('aguardando');
  var feedbackVisitas = document.getElementById('feedback-visitas');
  var restantes = botoes.length;
  botoes.forEach(function (botao) {
    botao.addEventListener('click', function () {
      if (botao.disabled) return;
      botao.disabled = true;
      botao.textContent = 'Autorizado ✓';
      restantes -= 1;
      aguardando.textContent = restantes > 0
        ? '● ' + restantes + (restantes === 1 ? ' visita aguardando autorização' : ' visitas aguardando autorização')
        : '● Nenhuma visita aguardando autorização';
      feedbackVisitas.textContent = 'Visita fictícia autorizada e registrada na demonstração.';
    });
  });

  // Busca no histórico fictício, com retorno visível quando nada casa.
  var busca = document.getElementById('busca');
  var itens = document.querySelectorAll('#historico li');
  var feedbackBusca = document.getElementById('feedback-busca');
  busca.addEventListener('input', function () {
    var termo = busca.value.trim().toLowerCase();
    var visiveis = 0;
    itens.forEach(function (item) {
      var mostra = termo === '' || item.textContent.toLowerCase().indexOf(termo) !== -1;
      item.style.display = mostra ? '' : 'none';
      if (mostra) visiveis += 1;
    });
    if (termo === '') {
      feedbackBusca.textContent = '';
    } else if (visiveis === 0) {
      feedbackBusca.textContent = 'Nenhum registro fictício encontrado para "' + busca.value.trim() + '". Tente 302, 101, 405 ou ABC1D23.';
    } else {
      feedbackBusca.textContent = visiveis + (visiveis === 1 ? ' registro fictício encontrado.' : ' registros fictícios encontrados.');
    }
  });

  // Encomendas: aviso simulado com retorno visível na própria página.
  document.getElementById('simular-aviso').addEventListener('click', function () {
    document.getElementById('feedback-encomenda').textContent =
      'Aviso simulado enviado à unidade 101. Na versão real, o morador recebe o aviso e retira com código ou QR.';
  });

  // KOMODO AI simulado: respostas prontas sobre os dados fictícios.
  var respostaIa = document.getElementById('resposta-ia');
  document.querySelectorAll('.pergunta').forEach(function (botao) {
    botao.addEventListener('click', function () {
      respostaIa.textContent = botao.getAttribute('data-resposta');
    });
  });

  // Ocorrência: abre e fecha o exemplo, com texto do botão acompanhando.
  var detalhe = document.getElementById('detalhe-ocorrencia');
  var verOcorrencia = document.getElementById('ver-ocorrencia');
  verOcorrencia.addEventListener('click', function () {
    var abrir = detalhe.classList.contains('hidden');
    detalhe.classList.toggle('hidden', !abrir);
    verOcorrencia.textContent = abrir ? 'Ocultar exemplo' : 'Ver como funciona';
  });
})();
