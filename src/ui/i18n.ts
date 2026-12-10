import type { Track } from '../core/track';
import { readItem, writeItem } from './storage';

/**
 * Every piece of interface text, in Portuguese and in English, and the page's current language.
 * The page switches language live: whatever is drawn every frame reads `t()` as it draws, and
 * whatever is built once listens to `onLangChange` and builds itself again.
 *
 * Nothing here touches `document`, `location` or `navigator` when the module loads, so the tests
 * can import it in Node.
 */

export type Lang = 'pt' | 'en';

/** Where the chosen language is remembered between visits. */
const STORAGE_KEY = 'darwin-gp:lang';
const HTML_LANG: Record<Lang, string> = { pt: 'pt-BR', en: 'en' };

export const pt = {
  // Header
  'header.tagline': 'Carros de Fórmula 1 aprendendo a pilotar em circuitos reais, por seleção natural. Nenhum gradiente é calculado.',
  'stat.generation': 'Geração',
  'stat.running': 'Na pista',
  'stat.lap': 'Melhor volta',
  'stat.record': 'Recorde',
  'stat.noLap': 'sem volta',
  'stat.runningValue': '{n} de {total}',
  'spark.aria': 'Recorde ao longo das gerações: ir para o gráfico completo',
  'lang.aria': 'Idioma',
  'lang.pt': 'Português',
  'lang.en': 'Inglês',
  'intro.open': 'Como funciona?',

  // First visit: what is on the page, in three short paragraphs at the top of the pit wall
  'intro.heading': 'Como funciona',
  'intro.screen':
    'Na tela, carros de Fórmula 1 com física real, cada um guiado por uma rede neural pequena. Nenhum deles foi programado para pilotar.',
  'intro.learning':
    'A cada geração, os que vão mais longe e mais rápido passam seus pesos adiante, com pequenas variações. Nenhum gradiente é calculado: é seleção natural.',
  'intro.try':
    'Experimente trocar o circuito, o algoritmo e a velocidade, ou clique num carro da classificação para segui-lo. O carro fantasma é a melhor volta até agora.',
  'intro.done': 'Entendi',

  // Track view, network, telemetry (accessible names)
  'view.aria3d': 'Vista 3D do circuito com os carros da geração atual',
  'view.ariaMap': 'Mapa do circuito com os carros da geração atual',
  'view.ariaMinimap': 'Mapa da volta inteira',
  'view.camera': 'Câmera',
  'view.chase': 'Perseguição',
  'view.tv': 'TV',
  'view.onboard': 'Onboard',
  'view.aerial': 'Aérea',
  'view.map': 'Mapa',
  'brain.aria': 'Rede neural do líder: o que cada sensor está dizendo e o que ela decide',
  'dash.aria': 'Telemetria do líder: pedais, volante, velocidade, motor, aerodinâmica, energia, pneus, freios, forças G e altimetria',
  'brain.ariaFollowed': 'Rede neural do nº {n}: o que cada sensor está dizendo e o que ela decide',
  'dash.ariaFollowed': 'Telemetria do nº {n}: pedais, volante, velocidade, motor, aerodinâmica, energia, pneus, freios, forças G e altimetria',
  'brain.ariaWatched': 'Rede neural de {name}: o que cada sensor está dizendo e o que ela decide',
  'dash.ariaWatched': 'Telemetria de {name}: pedais, volante, velocidade, motor, aerodinâmica, energia, pneus, freios, forças G e altimetria',
  // On a phone the network starts folded away behind a button
  'brain.show': 'Mostrar a rede neural',
  'brain.hide': 'Esconder a rede neural',

  // Following a car picked in the timing tower
  'follow.badge': 'Seguindo o nº {n} · Voltar ao líder (Esc)',

  // Watching a saved driver, alone on the circuit, while the training waits
  'watch.banner': 'Assistindo: {name}',
  'watch.back': 'Voltar ao treino (Esc)',
  // The shipped champion being watched, named for the circuit on screen
  'champion.name': 'Campeão de {track}',
  'champion.universal': 'Piloto universal',

  // Circuit chooser and card
  'circuit.heading': 'Circuito',
  'circuit.change': 'Trocar de circuito',
  'circuit.newTrack': 'Sortear pista',
  'circuit.watchChampion': 'Assistir ao campeão',
  'circuit.watchUniversal': 'Assistir ao piloto universal',
  'circuit.real': 'Circuitos reais',
  'circuit.drawn': 'Pistas sorteadas',
  'circuit.generated': 'Pista inventada pelo gerador: relevo, compensação e às vezes uma curva invertida.',
  'circuit.length': 'Extensão',
  'circuit.turns': 'Curvas',
  'circuit.relief': 'Desnível',
  'circuit.drs': 'DRS',
  'circuit.zone': '{n} zona',
  'circuit.zones': '{n} zonas',
  'circuit.direction': 'Sentido',
  'circuit.clockwise': 'horário',
  'circuit.anticlockwise': 'anti-horário',
  'circuit.width': 'Largura',
  'circuit.bestLap': 'Melhor volta dos pilotos',
  'circuit.champion': 'Volta do campeão',
  'circuit.pole': 'Pole de referência (aprox.)',
  'circuit.noLapYet': 'Nenhum piloto completou uma volta ainda.',
  'circuit.slower': '{gap} s mais lenta que a pole (+{share}%)',
  'circuit.faster': '{gap} s mais rápida que a pole',

  // Circuit and country names
  'track.interlagos': 'Interlagos',
  'track.monza': 'Monza',
  'track.spa': 'Spa-Francorchamps',
  'track.silverstone': 'Silverstone',
  'track.monaco': 'Mônaco',
  'track.spielberg': 'Spielberg',
  'track.zandvoort': 'Zandvoort',
  'track.cota': 'Circuito das Américas',
  'track.barcelona': 'Barcelona',
  'track.hungaroring': 'Hungaroring',
  'track.imola': 'Ímola',
  'track.bahrain': 'Bahrein',
  'track.seed': 'Pista #{n}',
  'country.BR': 'Brasil',
  'country.IT': 'Itália',
  'country.BE': 'Bélgica',
  'country.GB': 'Reino Unido',
  'country.MC': 'Mônaco',
  'country.AT': 'Áustria',
  'country.NL': 'Países Baixos',
  'country.US': 'Estados Unidos',
  'country.ES': 'Espanha',
  'country.HU': 'Hungria',
  'country.BH': 'Bahrein',
  'country.none': 'pista sorteada',

  // Learning algorithms
  'algo.heading': 'Algoritmo de aprendizado',
  'algo.random': 'Busca aleatória',
  'algo.hill': 'Subida de encosta',
  'algo.genetic': 'Algoritmo genético',
  'algo.es': 'Estratégia evolutiva',
  'algo.de': 'Evolução diferencial',
  'algo.random.short': 'Aleatória',
  'algo.hill.short': 'Encosta',
  'algo.genetic.short': 'Genético',
  'algo.es.short': 'Estratégia',
  'algo.de.short': 'Diferencial',
  'algo.random.hint': 'Sorteia pilotos novos a cada geração e guarda só o melhor. É a régua: quem não ganha dela não está aprendendo.',
  'algo.hill.hint': 'Um piloto só. Testa pequenas variações dele e troca apenas quando alguma vai mais longe.',
  'algo.genetic.hint': 'Uma população inteira: os melhores viram pais, os filhos misturam os genes e sofrem mutações.',
  'algo.es.hint':
    'Ajusta uma distribuição de pilotos: move a média na direção dos melhores e regula sozinha o tamanho do passo. Nos testes, é a que aprende os circuitos reais mais depressa.',
  'algo.de.hint':
    'Cada piloto enfrenta um desafiante: ele mesmo, puxado na direção de um dos melhores e empurrado pela diferença entre outros dois. Fica quem for melhor, e a força do puxão se ajusta pelo que deu certo.',

  // Controls
  'controls.population': 'Carros por geração',
  'controls.speed': 'Velocidade da simulação',
  'controls.pause': 'Pausar',
  'controls.resume': 'Continuar',
  'controls.pauseTitle': 'Pausar (espaço)',
  'controls.resumeTitle': 'Continuar (espaço)',
  'controls.reset': 'Recomeçar do zero',
  'controls.keys': 'Teclado: 1–5 câmera · espaço pausa · F tela cheia · Esc volta ao líder',
  'controls.keysNoFullscreen': 'Teclado: 1–5 câmera · espaço pausa · Esc volta ao líder',
  'speed.max': 'Máxima',

  // My drivers: champions saved in this browser, their times checked on every circuit
  'pilots.heading': 'Meus pilotos',
  'pilots.save': 'Salvar piloto',
  'pilots.saveWait': 'Espere a primeira geração terminar.',
  'pilots.saveDone': 'Este campeão já está salvo.',
  'pilots.saved': 'Salvo: {name}.',
  'pilots.full': 'Limite de {n} pilotos: apague um para salvar outro.',
  'pilots.noStorage': 'Este navegador não deixa a página guardar dados: os pilotos somem ao fechar a página.',
  'pilots.empty': 'Nenhum piloto salvo. Salve o melhor do treino para assistir a ele ou treinar a partir dele depois.',
  'pilots.origin': 'Treinado em {track} · {algo} · geração {n}',
  'pilots.checking': 'Conferindo os tempos: {n} de {total} circuitos',
  'pilots.overall': 'Completa {n} de {total} circuitos · {gap} acima da pole em média',
  'pilots.overallNone': 'Não completa nenhum circuito',
  'pilots.times': 'Tempos conferidos',
  'pilots.notFinished': 'não completa',
  'pilots.oldVersion': 'Feito numa versão antiga do simulador: não roda mais.',
  'pilots.rename': 'Renomear',
  'pilots.renameSave': 'Salvar',
  'pilots.renameCancel': 'Cancelar',
  'pilots.nameLabel': 'Nome do piloto',
  'pilots.nameHint': 'De 3 a 24 caracteres: letras, números, espaços ou hífens.',
  'pilots.delete': 'Apagar',
  'pilots.deleteConfirm': 'Apagar mesmo?',
  'pilots.watch': 'Assistir',
  'pilots.trainFrom': 'Treinar a partir deste',
  'pilots.trainFromConfirm': 'Perder o campeão atual?',
  'pilots.ancestor': 'Descende de {name}',
  'pilots.inRanking': 'No ranking como {name}',

  // The online ranking: the best drivers sent by every visitor, overall or on one circuit
  'ranking.heading': 'Ranking',
  'ranking.board': 'Qual ranking',
  'ranking.overall': 'Geral (12 circuitos)',
  'ranking.refresh': 'Atualizar',
  'ranking.loading': 'Carregando o ranking…',
  'ranking.unavailable': 'Ranking indisponível.',
  'ranking.oldVersion': 'O ranking está em outra versão do simulador.',
  'ranking.empty': 'Ninguém neste ranking ainda. Envie um piloto de Meus pilotos.',
  'ranking.mine': 'Seu',
  'ranking.lap': '{lap} · {gap} da pole',
  'ranking.cannotRun': 'Este piloto não roda nesta versão da página.',
  'ranking.fetching': 'Buscando o piloto no ranking…',
  'ranking.championAppeared': 'Um campeão novo, ainda não salvo, apareceu nesse meio-tempo: clique de novo em Treinar a partir deste.',
  // Sending a saved driver from My drivers, and what became of it
  'ranking.send': 'Enviar ao ranking',
  'ranking.sending': 'Enviando…',
  'ranking.sent': 'Enviado: {n}º no geral.',
  'ranking.sentUnranked': 'Enviado ao ranking.',
  'ranking.duplicate': 'Este cérebro já estava no ranking, como {name}.',
  'ranking.failedUnavailable': 'Ranking indisponível agora: tente mais tarde.',
  'ranking.failedBusy': 'O ranking está ocupado: tente de novo em instantes.',
  'ranking.failedLimit': 'Limite de envios por hora atingido.',
  'ranking.failedOld': 'O ranking usa outra versão do simulador.',
  'ranking.failedRefused': 'O ranking recusou este piloto.',
  'ranking.renamedHereOnly': 'Renomeado aqui; no ranking continua {name}.',

  // Side panels
  'history.heading': 'Evolução por geração',
  'history.record': 'recorde',
  'history.mean': 'média da geração',
  'history.waiting': 'A primeira geração ainda está na pista.',
  'history.generation': 'ger. {n}',
  'history.hover': 'ger. {n}: recorde {record}, média {mean}',
  'tower.heading': 'Classificação',
  'tower.car': 'nº {n}',
  'tower.laps': '{n} voltas',
  'tower.outAt': 'aos {n} m',
  'status.running': 'na pista',
  'status.crashed': 'saiu da pista',
  'status.spun': 'rodou',
  'status.stalled': 'parou',
  'status.finished': 'completou',
  'status.timeout': 'sem tempo',
  'score.heading': 'Pontos do líder',
  'score.headingFollowed': 'Pontos do nº {n}',
  'score.headingWatched': 'Pontos de {name}',
  'score.progress': 'Distância percorrida',
  'score.pace': 'Ritmo nas voltas completas',
  'score.penalty': 'Saída, rodada ou parada',
  'score.total': 'Total',

  // Logbook
  'log.heading': 'Diário de bordo',
  'log.empty': 'Os marcos do treino aparecem aqui: primeira volta, corrida completa, recordes.',
  'log.when': 'Ger. {n}',
  'log.halfLap': 'Um carro passou da metade da volta.',
  'log.firstLap': 'Primeira volta completa.',
  'log.fullRace': 'Corrida completa: {laps} voltas seguidas sem sair da pista.',
  'log.lapRecord': 'Melhor volta caiu para {time}.',
  'log.algorithm': 'Troca de algoritmo: {name}. Os pilotos atuais seguem na pista.',
  'log.track': 'Novo circuito: {name}.',
  'log.trackLearned': 'Novo circuito: {name}. Os pilotos levam o que aprenderam no anterior.',
  'log.glLost': 'A vista 3D parou (a placa de vídeo liberou o contexto WebGL). O treino segue no mapa 2D.',
  'log.trainFrom': 'Treino recomeçado a partir de {name}.',

  // Toasts over the view: a milestone of the log, after its generation
  'toast': 'Ger. {n}: {text}',

  // Steering, in the network view and in the telemetry
  'steer.straight': 'reto',
  'steer.right': '{n}% dir.',
  'steer.left': '{n}% esq.',

  // Network view
  'net.title': 'REDE DO LÍDER',
  'net.titleFollowed': 'REDE DO CARRO SEGUIDO',
  'net.titleWatched': 'REDE DO PILOTO SALVO',
  'net.titleChampion': 'REDE DO CAMPEÃO',
  'net.titleUniversal': 'REDE DO PILOTO UNIVERSAL',
  'net.titleRanking': 'REDE DO PILOTO DO RANKING',
  'net.car': 'carro nº {n}',
  'net.group.vision': 'VISÃO',
  'net.group.position': 'POSIÇÃO',
  'net.group.body': 'CORPO',
  'net.group.map': 'MAPA',
  'net.group.car': 'CARRO',
  'net.group.inputs': 'ENTRADAS',
  'net.input': 'entrada {n}',
  'net.output': 'saída {n}',
  'net.excites': 'excita',
  'net.inhibits': 'inibe',

  // The network's inputs (by the keys of `inputKeys`) and outputs (by `OUTPUT_KEYS`)
  'input.ray:-90': 'esq. 90°',
  'input.ray:-45': 'esq. 45°',
  'input.ray:-20': 'esq. 20°',
  'input.ray:-8': 'esq. 8°',
  'input.ray:0': 'frente',
  'input.ray:8': 'dir. 8°',
  'input.ray:20': 'dir. 20°',
  'input.ray:45': 'dir. 45°',
  'input.ray:90': 'dir. 90°',
  'input.lateral': 'posição lateral',
  'input.angle': 'ângulo c/ pista',
  'input.speed': 'velocidade',
  'input.drift': 'deriva',
  'input.yaw': 'guinada',
  'input.accel-long': 'acel. long.',
  'input.accel-lat': 'acel. lateral',
  'input.steer': 'volante',
  'input.map:50': 'curva 0–50 m',
  'input.map:150': 'curva 50–150 m',
  'input.map:300': 'curva 150–300 m',
  'input.grade': 'rampa adiante',
  'input.bank': 'incl. lateral',
  'input.grip-front': 'pneus diant.',
  'input.grip-rear': 'pneus tras.',
  'input.drs': 'DRS',
  'output.steer': 'volante',
  'output.speed': 'vel. alvo',

  // What each input measures and how to read its value, in the network view's tips (by the keys
  // of `inputKeys`). They follow the input's label and a colon, so they start in lower case.
  'help.ray:-90': 'distância até a borda da pista a 90° à esquerda, em frações dos 20 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:-45': 'distância até a borda da pista a 45° à esquerda, em frações dos 40 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:-20': 'distância até a borda da pista a 20° à esquerda, em frações dos 80 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:-8': 'distância até a borda da pista a 8° à esquerda, em frações dos 160 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:0': 'distância até a borda da pista bem à frente, em frações dos 300 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:8': 'distância até a borda da pista a 8° à direita, em frações dos 160 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:20': 'distância até a borda da pista a 20° à direita, em frações dos 80 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:45': 'distância até a borda da pista a 45° à direita, em frações dos 40 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.ray:90': 'distância até a borda da pista a 90° à direita, em frações dos 20 m que o raio alcança; 1 = nenhuma borda até lá, 0 = borda colada no carro.',
  'help.lateral': 'onde o carro está na largura da pista; 0 no meio, −1 na borda esquerda, +1 na borda direita.',
  'help.angle': 'seno do ângulo entre o carro e a pista; 0 alinhado, positivo com o bico apontando para a direita, negativo para a esquerda, ±1 atravessado a 90°.',
  'help.speed': 'para a frente, em frações de 50 m/s; 0 parado, 1 = 180 km/h, cerca de 1,8 a 330 km/h, perto de 2 com o DRS aberto.',
  'help.drift': 'velocidade de lado do carro; 0 sem escorregar, +1 = 5 m/s escorregando para a direita, −1 para a esquerda, até ±1,5.',
  'help.yaw': 'quão depressa o carro gira em torno de si; +1 = 1,5 rad/s (86° por segundo) para a direita, −1 para a esquerda, até ±1,5.',
  'help.accel-long': 'aceleração para a frente medida no carro; positiva acelerando, negativa freando, 1 = 30 m/s² (cerca de 3 g), até ±2.',
  'help.accel-lat': 'aceleração de lado medida no carro; positiva numa curva à direita, negativa numa curva à esquerda, 1 = 30 m/s² (cerca de 3 g), até ±2.',
  'help.steer': 'quanto está girado; 0 reto, +1 todo para a direita, −1 todo para a esquerda.',
  'help.map:50': 'a curva mais fechada nos próximos 50 m, pelo mapa da pista; positiva para a direita, negativa para a esquerda, cerca de ±1 num grampo e perto de 0 numa reta.',
  'help.map:150': 'a curva mais fechada entre 50 e 150 m adiante, pelo mapa da pista; positiva para a direita, negativa para a esquerda, cerca de ±1 num grampo e perto de 0 numa reta.',
  'help.map:300': 'a curva mais fechada entre 150 e 300 m adiante, pelo mapa da pista; positiva para a direita, negativa para a esquerda, cerca de ±1 num grampo e perto de 0 numa reta.',
  'help.grade': 'a inclinação da pista 50 m à frente; positiva subindo, negativa descendo, 1 = rampa de 12,5%, até ±1,5.',
  'help.bank': 'a inclinação de lado da pista 50 m à frente; positiva com a borda esquerda mais alta (ajuda nas curvas à direita), negativa com a direita mais alta, 1 = 0,2 rad (cerca de 11°), até ±1,5.',
  'help.grip-front': 'aderência que sobra nos pneus dianteiros, pela temperatura e pelo desgaste; 0 = toda, −1 = 10% a menos, até −3 (30% a menos).',
  'help.grip-rear': 'aderência que sobra nos pneus traseiros, pela temperatura e pelo desgaste; 0 = toda, −1 = 10% a menos, até −3 (30% a menos).',
  'help.drs': 'a asa traseira móvel, que só abre nas zonas de DRS das retas; 0 fechada, 1 aberta, com menos arrasto.',

  // Telemetry
  'tele.driver': 'PILOTO',
  'tele.lastSeconds': 'últimos {n} s',
  'tele.speed': 'Velocidade',
  'tele.topSpeed': 'máx. {n} km/h',
  'tele.pedals': 'Acelerador · freio',
  'tele.wheel': 'Volante',
  'tele.engine': 'MOTOR',
  'tele.gear': 'marcha',
  'tele.aero': 'AERO',
  'tele.drag': 'arrasto {n} kN',
  'tele.drsOpen': 'aberto',
  'tele.drsCanOpen': 'pode abrir',
  'tele.drsClosed': 'fechado',
  'tele.downforce': 'Downforce',
  'tele.weight': '{n}× o peso',
  'tele.energy': 'ENERGIA',
  'tele.battery': 'Bateria',
  'tele.harvest': 'recupera',
  'tele.deploy': 'entrega',
  'tele.fuel': 'Combustível',
  'tele.tyres': 'PNEUS E FREIOS',
  'tele.wear': '{n}% gasto',
  'tele.brakes': 'Freios',
  'tele.front': 'D',
  'tele.rear': 'T',
  'tele.forces': 'FORÇAS G',
  'tele.vertical': 'vertical',
  'tele.vert': 'vert.',
  'tele.lat': 'lat.',
  'tele.braking': 'freada',
  'tele.traction': 'tração',
  'tele.profile': 'ALTIMETRIA DA VOLTA',
  'tele.flat': 'plano',
  'tele.uphill': 'subida {n}%',
  'tele.downhill': 'descida {n}%',
  'tele.relief': '{n} m de desnível',
};

export type TextKey = keyof typeof pt;

export const en: Record<TextKey, string> = {
  // Header
  'header.tagline': 'Formula 1 cars learning to drive on real circuits, by natural selection. No gradient is ever computed.',
  'stat.generation': 'Generation',
  'stat.running': 'On track',
  'stat.lap': 'Best lap',
  'stat.record': 'Record',
  'stat.noLap': 'no lap',
  'stat.runningValue': '{n} of {total}',
  'spark.aria': 'Record over the generations: go to the full chart',
  'lang.aria': 'Language',
  'lang.pt': 'Portuguese',
  'lang.en': 'English',
  'intro.open': 'How does it work?',

  // First visit: what is on the page, in three short paragraphs at the top of the pit wall
  'intro.heading': 'How it works',
  'intro.screen': 'On screen, Formula 1 cars with real physics, each one driven by a small neural network. None of them was programmed to drive.',
  'intro.learning':
    'Every generation, the ones that go furthest and fastest pass their weights on, with small variations. No gradient is computed: it is natural selection.',
  'intro.try':
    'Try another circuit, algorithm or speed, or click a car in the standings to follow it. The ghost car is the fastest lap so far.',
  'intro.done': 'Got it',

  // Track view, network, telemetry (accessible names)
  'view.aria3d': '3D view of the circuit with the cars of the current generation',
  'view.ariaMap': 'Map of the circuit with the cars of the current generation',
  'view.ariaMinimap': 'Map of the whole lap',
  'view.camera': 'Camera',
  'view.chase': 'Chase',
  'view.tv': 'TV',
  'view.onboard': 'Onboard',
  'view.aerial': 'Aerial',
  'view.map': 'Map',
  'brain.aria': "The leader's neural network: what each sensor is saying and what it decides",
  'dash.aria': "The leader's telemetry: pedals, steering, speed, engine, aerodynamics, energy, tyres, brakes, g-forces and elevation",
  'brain.ariaFollowed': 'The neural network of no. {n}: what each sensor is saying and what it decides',
  'dash.ariaFollowed': 'The telemetry of no. {n}: pedals, steering, speed, engine, aerodynamics, energy, tyres, brakes, g-forces and elevation',
  'brain.ariaWatched': "{name}'s neural network: what each sensor is saying and what it decides",
  'dash.ariaWatched': "{name}'s telemetry: pedals, steering, speed, engine, aerodynamics, energy, tyres, brakes, g-forces and elevation",
  // On a phone the network starts folded away behind a button
  'brain.show': 'Show the neural network',
  'brain.hide': 'Hide the neural network',

  // Following a car picked in the timing tower
  'follow.badge': 'Following no. {n} · Back to the leader (Esc)',

  // Watching a saved driver, alone on the circuit, while the training waits
  'watch.banner': 'Watching: {name}',
  'watch.back': 'Back to training (Esc)',
  // The shipped champion being watched, named for the circuit on screen
  'champion.name': '{track} champion',
  'champion.universal': 'Universal driver',

  // Circuit chooser and card
  'circuit.heading': 'Circuit',
  'circuit.change': 'Change circuit',
  'circuit.newTrack': 'Random track',
  'circuit.watchChampion': 'Watch the champion',
  'circuit.watchUniversal': 'Watch the universal driver',
  'circuit.real': 'Real circuits',
  'circuit.drawn': 'Random tracks',
  'circuit.generated': 'A track made up by the generator: hills, banking and now and then an off-camber corner.',
  'circuit.length': 'Length',
  'circuit.turns': 'Turns',
  'circuit.relief': 'Elevation change',
  'circuit.drs': 'DRS',
  'circuit.zone': '{n} zone',
  'circuit.zones': '{n} zones',
  'circuit.direction': 'Direction',
  'circuit.clockwise': 'clockwise',
  'circuit.anticlockwise': 'anticlockwise',
  'circuit.width': 'Width',
  'circuit.bestLap': "Drivers' best lap",
  'circuit.champion': "Champion's lap",
  'circuit.pole': 'Reference pole (approx.)',
  'circuit.noLapYet': 'No driver has completed a lap yet.',
  'circuit.slower': '{gap} s slower than pole (+{share}%)',
  'circuit.faster': '{gap} s faster than pole',

  // Circuit and country names
  'track.interlagos': 'Interlagos',
  'track.monza': 'Monza',
  'track.spa': 'Spa-Francorchamps',
  'track.silverstone': 'Silverstone',
  'track.monaco': 'Monaco',
  'track.spielberg': 'Spielberg',
  'track.zandvoort': 'Zandvoort',
  'track.cota': 'Circuit of the Americas',
  'track.barcelona': 'Barcelona',
  'track.hungaroring': 'Hungaroring',
  'track.imola': 'Imola',
  'track.bahrain': 'Bahrain',
  'track.seed': 'Track #{n}',
  'country.BR': 'Brazil',
  'country.IT': 'Italy',
  'country.BE': 'Belgium',
  'country.GB': 'United Kingdom',
  'country.MC': 'Monaco',
  'country.AT': 'Austria',
  'country.NL': 'Netherlands',
  'country.US': 'United States',
  'country.ES': 'Spain',
  'country.HU': 'Hungary',
  'country.BH': 'Bahrain',
  'country.none': 'random track',

  // Learning algorithms
  'algo.heading': 'Learning algorithm',
  'algo.random': 'Random search',
  'algo.hill': 'Hill climbing',
  'algo.genetic': 'Genetic algorithm',
  'algo.es': 'Evolution strategy',
  'algo.de': 'Differential evolution',
  'algo.random.short': 'Random',
  'algo.hill.short': 'Hill',
  'algo.genetic.short': 'Genetic',
  'algo.es.short': 'Strategy',
  'algo.de.short': 'Differential',
  'algo.random.hint': 'Draws new drivers every generation and keeps only the best. It is the yardstick: whatever cannot beat it is not learning.',
  'algo.hill.hint': 'A single driver. It tries small variations of itself and switches only when one goes further.',
  'algo.genetic.hint': 'A whole population: the best become parents, and their children mix the genes and mutate.',
  'algo.es.hint':
    'Tunes a distribution of drivers: it moves the mean towards the best ones and sets its own step size. In the tests, it learns the real circuits fastest.',
  'algo.de.hint':
    'Each driver faces a challenger: itself, pulled towards one of the best and pushed by the difference between two others. The better one stays, and the strength of the pull adapts to what worked.',

  // Controls
  'controls.population': 'Cars per generation',
  'controls.speed': 'Simulation speed',
  'controls.pause': 'Pause',
  'controls.resume': 'Resume',
  'controls.pauseTitle': 'Pause (space)',
  'controls.resumeTitle': 'Resume (space)',
  'controls.reset': 'Start over',
  'controls.keys': 'Keyboard: 1–5 camera · space pauses · F full screen · Esc back to the leader',
  'controls.keysNoFullscreen': 'Keyboard: 1–5 camera · space pauses · Esc back to the leader',
  'speed.max': 'Max',

  // My drivers: champions saved in this browser, their times checked on every circuit
  'pilots.heading': 'My drivers',
  'pilots.save': 'Save driver',
  'pilots.saveWait': 'Wait for the first generation to end.',
  'pilots.saveDone': 'This champion is saved already.',
  'pilots.saved': 'Saved: {name}.',
  'pilots.full': 'Limit of {n} drivers: delete one to save another.',
  'pilots.noStorage': 'This browser does not let the page keep data: the drivers are lost when the page closes.',
  'pilots.empty': "No saved drivers. Save the training's best to watch it or train from it later.",
  'pilots.origin': 'Trained on {track} · {algo} · generation {n}',
  'pilots.checking': 'Checking the times: {n} of {total} circuits',
  'pilots.overall': 'Finishes {n} of {total} circuits · {gap} above pole on average',
  'pilots.overallNone': 'Finishes no circuit',
  'pilots.times': 'Checked times',
  'pilots.notFinished': 'does not finish',
  'pilots.oldVersion': 'Made in an old version of the simulator: it no longer runs.',
  'pilots.rename': 'Rename',
  'pilots.renameSave': 'Save',
  'pilots.renameCancel': 'Cancel',
  'pilots.nameLabel': 'Driver name',
  'pilots.nameHint': '3 to 24 characters: letters, digits, spaces or hyphens.',
  'pilots.delete': 'Delete',
  'pilots.deleteConfirm': 'Really delete?',
  'pilots.watch': 'Watch',
  'pilots.trainFrom': 'Train from this one',
  'pilots.trainFromConfirm': 'Lose the current champion?',
  'pilots.ancestor': 'Descends from {name}',
  'pilots.inRanking': 'In the ranking as {name}',

  // The online ranking: the best drivers sent by every visitor, overall or on one circuit
  'ranking.heading': 'Ranking',
  'ranking.board': 'Which ranking',
  'ranking.overall': 'Overall (12 circuits)',
  'ranking.refresh': 'Refresh',
  'ranking.loading': 'Loading the ranking…',
  'ranking.unavailable': 'Ranking unavailable.',
  'ranking.oldVersion': 'The ranking runs another version of the simulator.',
  'ranking.empty': 'Nobody in this ranking yet. Send a driver from My drivers.',
  'ranking.mine': 'Yours',
  'ranking.lap': '{lap} · {gap} from pole',
  'ranking.cannotRun': 'This driver does not run in this version of the page.',
  'ranking.fetching': 'Fetching the driver from the ranking…',
  'ranking.championAppeared': 'A new champion, not saved yet, appeared meanwhile: click Train from this one again.',
  // Sending a saved driver from My drivers, and what became of it
  'ranking.send': 'Send to the ranking',
  'ranking.sending': 'Sending…',
  'ranking.sent': 'Sent: number {n} overall.',
  'ranking.sentUnranked': 'Sent to the ranking.',
  'ranking.duplicate': 'This brain was in the ranking already, as {name}.',
  'ranking.failedUnavailable': 'Ranking unavailable now: try later.',
  'ranking.failedBusy': 'The ranking is busy: try again in a moment.',
  'ranking.failedLimit': 'Hourly send limit reached.',
  'ranking.failedOld': 'The ranking uses another version of the simulator.',
  'ranking.failedRefused': 'The ranking refused this driver.',
  'ranking.renamedHereOnly': 'Renamed here; in the ranking it is still {name}.',

  // Side panels
  'history.heading': 'Progress by generation',
  'history.record': 'record',
  'history.mean': 'generation mean',
  'history.waiting': 'The first generation is still on track.',
  'history.generation': 'gen. {n}',
  'history.hover': 'gen. {n}: record {record}, mean {mean}',
  'tower.heading': 'Standings',
  'tower.car': 'no. {n}',
  'tower.laps': '{n} laps',
  'tower.outAt': 'at {n} m',
  'status.running': 'on track',
  'status.crashed': 'off track',
  'status.spun': 'spun',
  'status.stalled': 'stopped',
  'status.finished': 'finished',
  'status.timeout': 'out of time',
  'score.heading': "Leader's points",
  'score.headingFollowed': 'Points of no. {n}',
  'score.headingWatched': "{name}'s points",
  'score.progress': 'Distance covered',
  'score.pace': 'Pace on full laps',
  'score.penalty': 'Off track, spin or stop',
  'score.total': 'Total',

  // Logbook
  'log.heading': 'Logbook',
  'log.empty': 'Training milestones show up here: first lap, full race, records.',
  'log.when': 'Gen. {n}',
  'log.halfLap': 'A car made it past half a lap.',
  'log.firstLap': 'First full lap.',
  'log.fullRace': 'Full race: {laps} laps in a row without leaving the track.',
  'log.lapRecord': 'Best lap down to {time}.',
  'log.algorithm': 'Algorithm swapped: {name}. The current drivers stay on track.',
  'log.track': 'New circuit: {name}.',
  'log.trackLearned': 'New circuit: {name}. The drivers take what they learned on the last one with them.',
  'log.glLost': 'The 3D view stopped (the graphics card released the WebGL context). Training goes on in the 2D map.',
  'log.trainFrom': 'Training restarted from {name}.',

  // Toasts over the view: a milestone of the log, after its generation
  'toast': 'Gen. {n}: {text}',

  // Steering, in the network view and in the telemetry
  'steer.straight': 'straight',
  'steer.right': '{n}% right',
  'steer.left': '{n}% left',

  // Network view
  'net.title': "LEADER'S NETWORK",
  'net.titleFollowed': "FOLLOWED CAR'S NETWORK",
  'net.titleWatched': "SAVED DRIVER'S NETWORK",
  'net.titleChampion': "CHAMPION'S NETWORK",
  'net.titleUniversal': "UNIVERSAL DRIVER'S NETWORK",
  'net.titleRanking': "RANKED DRIVER'S NETWORK",
  'net.car': 'car no. {n}',
  'net.group.vision': 'VISION',
  'net.group.position': 'POSITION',
  'net.group.body': 'BODY',
  'net.group.map': 'MAP',
  'net.group.car': 'CAR',
  'net.group.inputs': 'INPUTS',
  'net.input': 'input {n}',
  'net.output': 'output {n}',
  'net.excites': 'excites',
  'net.inhibits': 'inhibits',

  // The network's inputs (by the keys of `inputKeys`) and outputs (by `OUTPUT_KEYS`)
  'input.ray:-90': 'left 90°',
  'input.ray:-45': 'left 45°',
  'input.ray:-20': 'left 20°',
  'input.ray:-8': 'left 8°',
  'input.ray:0': 'ahead',
  'input.ray:8': 'right 8°',
  'input.ray:20': 'right 20°',
  'input.ray:45': 'right 45°',
  'input.ray:90': 'right 90°',
  'input.lateral': 'lateral position',
  'input.angle': 'angle to track',
  'input.speed': 'speed',
  'input.drift': 'drift',
  'input.yaw': 'yaw rate',
  'input.accel-long': 'long. accel.',
  'input.accel-lat': 'lat. accel.',
  'input.steer': 'steering',
  'input.map:50': 'bend 0–50 m',
  'input.map:150': 'bend 50–150 m',
  'input.map:300': 'bend 150–300 m',
  'input.grade': 'slope ahead',
  'input.bank': 'banking',
  'input.grip-front': 'front tyres',
  'input.grip-rear': 'rear tyres',
  'input.drs': 'DRS',
  'output.steer': 'steering',
  'output.speed': 'target speed',

  // What each input measures and how to read its value, in the network view's tips (by the keys
  // of `inputKeys`). They follow the input's label and a colon, so they start in lower case.
  'help.ray:-90': "distance to the track edge 90° to the left, as a share of the ray's 20 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:-45': "distance to the track edge 45° to the left, as a share of the ray's 40 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:-20': "distance to the track edge 20° to the left, as a share of the ray's 80 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:-8': "distance to the track edge 8° to the left, as a share of the ray's 160 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:0': "distance to the track edge straight ahead, as a share of the ray's 300 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:8': "distance to the track edge 8° to the right, as a share of the ray's 160 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:20': "distance to the track edge 20° to the right, as a share of the ray's 80 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:45': "distance to the track edge 45° to the right, as a share of the ray's 40 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.ray:90': "distance to the track edge 90° to the right, as a share of the ray's 20 m reach; 1 = no edge within reach, 0 = edge right at the car.",
  'help.lateral': 'where the car sits across the track; 0 in the middle, −1 at the left edge, +1 at the right edge.',
  'help.angle': 'sine of the angle between the car and the track; 0 lined up, positive with the nose pointing right, negative pointing left, ±1 sideways at 90°.',
  'help.speed': 'forward, as a share of 50 m/s; 0 standing still, 1 = 180 km/h, about 1.8 at 330 km/h, close to 2 with the DRS open.',
  'help.drift': "the car's sideways speed; 0 with no sliding, +1 = sliding right at 5 m/s, −1 sliding left, capped at ±1.5.",
  'help.yaw': 'how fast the car turns about itself; +1 = 1.5 rad/s (86° a second) to the right, −1 to the left, capped at ±1.5.',
  'help.accel-long': 'forward acceleration measured in the car; positive speeding up, negative braking, 1 = 30 m/s² (about 3 g), capped at ±2.',
  'help.accel-lat': 'sideways acceleration measured in the car; positive in a right-hand bend, negative in a left-hand one, 1 = 30 m/s² (about 3 g), capped at ±2.',
  'help.steer': 'how far the wheel is turned; 0 straight, +1 full lock to the right, −1 full lock to the left.',
  'help.map:50': 'the tightest bend in the next 50 m, from the track map; positive turning right, negative turning left, about ±1 for a hairpin and near 0 on a straight.',
  'help.map:150': 'the tightest bend between 50 and 150 m ahead, from the track map; positive turning right, negative turning left, about ±1 for a hairpin and near 0 on a straight.',
  'help.map:300': 'the tightest bend between 150 and 300 m ahead, from the track map; positive turning right, negative turning left, about ±1 for a hairpin and near 0 on a straight.',
  'help.grade': "the track's gradient 50 m ahead; positive uphill, negative downhill, 1 = a 12.5% gradient, capped at ±1.5.",
  'help.bank': "the track's sideways tilt 50 m ahead; positive with the left edge higher (it helps in right-hand bends), negative with the right edge higher, 1 = 0.2 rad (about 11°), capped at ±1.5.",
  'help.grip-front': 'grip left in the front tyres, from their temperature and wear; 0 = all of it, −1 = 10% less, down to −3 (30% less).',
  'help.grip-rear': 'grip left in the rear tyres, from their temperature and wear; 0 = all of it, −1 = 10% less, down to −3 (30% less).',
  'help.drs': 'the rear wing flap, which opens only in the DRS zones on the straights; 0 closed, 1 open, with less drag.',

  // Telemetry
  'tele.driver': 'DRIVER',
  'tele.lastSeconds': 'last {n} s',
  'tele.speed': 'Speed',
  'tele.topSpeed': 'max {n} km/h',
  'tele.pedals': 'Throttle · brake',
  'tele.wheel': 'Steering',
  'tele.engine': 'ENGINE',
  'tele.gear': 'gear',
  'tele.aero': 'AERO',
  'tele.drag': 'drag {n} kN',
  'tele.drsOpen': 'open',
  'tele.drsCanOpen': 'can open',
  'tele.drsClosed': 'closed',
  'tele.downforce': 'Downforce',
  'tele.weight': '{n}× its weight',
  'tele.energy': 'ENERGY',
  'tele.battery': 'Battery',
  'tele.harvest': 'harvest',
  'tele.deploy': 'deploy',
  'tele.fuel': 'Fuel',
  'tele.tyres': 'TYRES AND BRAKES',
  'tele.wear': '{n}% worn',
  'tele.brakes': 'Brakes',
  'tele.front': 'F',
  'tele.rear': 'R',
  'tele.forces': 'G-FORCES',
  'tele.vertical': 'vertical',
  'tele.vert': 'vert.',
  'tele.lat': 'lat.',
  'tele.braking': 'braking',
  'tele.traction': 'accel.',
  'tele.profile': 'LAP ELEVATION',
  'tele.flat': 'flat',
  'tele.uphill': 'uphill {n}%',
  'tele.downhill': 'downhill {n}%',
  'tele.relief': '{n} m elevation change',
};

const dictionaries: Record<Lang, Record<TextKey, string>> = { pt, en };

let current: Lang = 'pt';
const listeners: Array<(lang: Lang) => void> = [];

const asLang = (value: string | null): Lang | null => (value === 'pt' || value === 'en' ? value : null);

/**
 * The page's language: an explicit `?lang=` first, then the visitor's earlier choice, then the
 * browser's language. Portuguese when nothing says otherwise, English for any other language.
 */
export function pickLang(query: string | null, stored: string | null, browser: string | undefined): Lang {
  const chosen = asLang(query) ?? asLang(stored);
  if (chosen) return chosen;
  if (!browser) return 'pt';
  return /^pt(-|$)/i.test(browser) ? 'pt' : 'en';
}

/**
 * Whether `object` has `key` of its own. Not `Object.hasOwn`: the browsers without WebGL 2, which
 * the 2D map is there for, may be too old for it, and these lookups run as the page starts.
 */
const hasOwn = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** Fills `{name}` markers from `params`; a marker without a parameter stays as it is. */
export function format(text: string, params?: Record<string, string | number>): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (marker, name: string) => (hasOwn(params, name) ? String(params[name]) : marker));
}

/** The text of `key` in the current language. */
export function t(key: TextKey, params?: Record<string, string | number>): string {
  return format(dictionaries[current][key] ?? key, params);
}

/** A key built at run time (an input, a circuit, a country), or undefined when there is none. */
function lookup(key: string): string | undefined {
  return hasOwn(pt, key) ? dictionaries[current][key as TextKey] : undefined;
}

/** Reads the language once, when the page starts, and marks the document with it. */
export function initLang(): Lang {
  current = pickLang(new URLSearchParams(location.search).get('lang'), readItem(STORAGE_KEY), navigator.language);
  document.documentElement.lang = HTML_LANG[current];
  return current;
}

export function getLang(): Lang {
  return current;
}

/** Switches the page's language, remembers it for the next visit and tells every listener. */
export function setLang(lang: Lang): void {
  writeItem(STORAGE_KEY, lang);
  if (lang === current) return;
  current = lang;
  document.documentElement.lang = HTML_LANG[lang];
  for (const listener of listeners) listener(lang);
}

export function onLangChange(listener: (lang: Lang) => void): void {
  listeners.push(listener);
}

/** Fills the static page from its `data-i18n` (text), `data-i18n-aria` (aria-label) and `data-i18n-title` attributes. */
export function applyDom(root: ParentNode): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n]')) el.textContent = t(el.dataset.i18n as TextKey);
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria as TextKey));
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle as TextKey);
}

/** Short name of a network input, by its key from `inputKeys`. */
export function inputLabel(key: string): string {
  return lookup(`input.${key}`) ?? key;
}

/** What a network input measures and how to read its value, by its key; empty when there is no text for it. */
export function inputHelp(key: string): string {
  return lookup(`help.${key}`) ?? '';
}

/** Short name of a network output, by its key from `OUTPUT_KEYS`. */
export function outputLabel(key: string): string {
  return lookup(`output.${key}`) ?? key;
}

/**
 * A real circuit's name, or "Track #N" for the procedural `seed-N`. Only the id and the name are
 * read, so a saved driver's circuit is named from its stored id without building the track.
 */
export function trackName(track: Pick<Track, 'id' | 'name'>): string {
  const seed = /^seed-(\d+)$/.exec(track.id);
  if (seed) return t('track.seed', { n: seed[1] });
  return lookup(`track.${track.id}`) ?? track.name;
}

/** A country by its ISO 3166-1 alpha-2 code; no code means a procedural track. */
export function countryName(code: string | undefined): string {
  if (code === undefined) return t('country.none');
  return lookup(`country.${code}`) ?? code;
}
