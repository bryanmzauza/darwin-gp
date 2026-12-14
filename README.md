# Darwin GP

![Darwin GP em Spa-Francorchamps: o líder da 51ª geração freando a 176 km/h para a primeira curva, diante da arquibancada, com a rede neural à esquerda, a telemetria embaixo e o cartão do circuito à direita](docs/preview.png)

Carros de Fórmula 1 aprendendo a pilotar em circuitos reais, por seleção natural, em 3D, direto no navegador. Nenhum gradiente é calculado: cada carro é uma rede neural pequena, e a única informação que o treino recebe é quanto cada carro andou e com que ritmo.

São doze circuitos reais no comprimento oficial, com o relevo tirado de modelos de elevação por satélite. O carro tem os números públicos de um F1 atual: 800 kg, 620 kW de motor a combustão mais 120 kW elétricos, oito marchas, downforce, DRS, bateria, quatro pneus que esquentam e se desgastam, freios que aquecem e combustível que acaba. Tudo isso entra na física, e a rede precisa aprender a lidar com isso usando só os sensores que um piloto teria.

Dá para trocar o algoritmo de aprendizado **no meio do treino** sem perder o que os carros já aprenderam, trocar de circuito e ver os pilotos levarem o conhecimento junto, e acompanhar em tempo real o que a rede do líder, ou de um carro escolhido na classificação, está decidindo e tudo o que o carro mede.

## Rodando

```bash
npm install
npm run dev              # abre a simulação em http://localhost:5173
npm test                 # testes do núcleo, da física, dos circuitos, dos algoritmos, da matemática, dos dois idiomas, da interface (carro em foco, atalhos, avisos, mini-gráfico, mapa de batidas, fantasma, linhas da rede, prévia do link, seed sorteada), dos pilotos salvos (pesos guardados em texto, nomes sorteados e digitados, tempos conferidos nos doze circuitos, lista guardada no navegador, fila das conferências, assistir a um piloto), dos campeões (a volta gravada refeita bit a bit, o piloto universal, o campeão de cada pista), do ranking online (o servidor e o que a página pede a ele) e da corrida de ouro
npm run golden           # refaz a corrida de ouro e compara com a gravada, bit a bit
npm run typecheck        # checagem de tipos
npm run build            # versão estática em dist/
npm run reference        # piloto de referência: uma volta em cada circuito, comparada com a pole
npm run bench            # comparação dos algoritmos em várias seeds, sem interface
npm run champions        # treina de novo o campeão de cada circuito e o grava em src/core/champions.ts
npm run universal -- --holdout interlagos  # treina de novo o piloto universal, com Interlagos fora do treino
npm run import:circuits  # baixa as fontes e refaz os dados dos circuitos (os prontos já estão no repositório)
npm run server           # sobe o servidor do ranking nesta máquina, em http://localhost:8787, que a página do npm run dev já chama
npm run build:server     # gera o servidor do ranking num arquivo só, dist-server/main.js, para instalar (veja server/README.md)
```

Não há dependência de runtime: é TypeScript, com o Vite para servir e empacotar, e WebGL 2 puro para o 3D.

### Parâmetros de URL

A URL reproduz um treino: a mesma seed, o mesmo circuito e o mesmo algoritmo dão o mesmo resultado.

| Parâmetro | Valores | Padrão |
|---|---|---|
| `track` | `interlagos`, `monza`, `spa`, `silverstone`, `monaco`, `spielberg`, `zandvoort`, `cota`, `barcelona`, `hungaroring`, `imola`, `bahrain`, ou `seed-N` para uma pista sorteada | `interlagos` |
| `algo` | `random`, `hill`, `genetic`, `es`, `de` | `genetic` |
| `seed` | um número inteiro de 1 a 999 999 999 | sorteada (1 a 999 999) e escrita no link |
| `view` | `chase`, `tv`, `onboard`, `aerial`, `map` | `chase` |
| `speed` | `1`, `4`, `16`, `max` | `4` |
| `lang` | `pt`, `en` | o idioma do navegador (português, ou inglês para qualquer outro); a escolha nos botões PT/EN fica lembrada na próxima visita |

Sem `seed`, a página sorteia uma e a escreve no link: copiar o endereço reproduz o treino.

Exemplo: `?track=spa&algo=es&speed=max&view=onboard`. Um valor que a página não conhece volta para o padrão.

## O que aparece na tela

- **Cabeçalho**, no alto: o link **Como funciona?** ao lado do título, geração, carros na pista, melhor volta, recorde, um mini-gráfico do recorde ao longo de todas as gerações (um clique nele leva ao gráfico completo) e o seletor de idioma **PT/EN**, que troca a página inteira na hora, sem reiniciar o treino.
- **Cartão de primeira visita**, no alto da coluna da direita: em três parágrafos curtos, o que está na tela, como os carros aprendem e o que experimentar. **Entendi** fecha o cartão e a página lembra disso nas próximas visitas; num navegador que não deixa guardar nada, ele volta a cada visita. O link **Como funciona?** traz o cartão de volta a qualquer momento.
- **Rede do carro em foco**, à esquerda. Os 25 sensores agrupados pelo que são (visão, posição, corpo, mapa, carro), os 12 neurônios e as duas saídas, com o que elas estão pedindo ao carro naquele instante ("21% dir.", "268 km/h"). Cada ligação aparece com o sinal que está carregando agora (peso × ativação): azul excita o neurônio seguinte, laranja inibe, e as que não estão fazendo nada somem. Com o mouse sobre o nome de uma entrada, uma dica diz o que ela mede e como ler o valor: o sinal, a escala e o que 1 e −1 querem dizer. No celular a dica abre com um toque no nome; um toque em outra entrada leva a dica para ela, e um toque fora a fecha.
- **Vista 3D**, no centro, com quatro câmeras (perseguição, TV, onboard e aérea) e o mapa 2D.
- **Telemetria do carro em foco**, embaixo, agrupada como na tela de um engenheiro de pista:
  - pedais, volante e velocidade dos últimos 10 s, com uma faixa verde onde o DRS esteve aberto;
  - marcha, velocidade, rotação e luzes de troca;
  - DRS (fechado, pode abrir, aberto), downforce em kN e em múltiplos do peso, arrasto;
  - bateria do ERS, entrega e recuperação do MGU-K, combustível;
  - os quatro pneus vistos de cima, coloridos pela temperatura, com carga e desgaste, e a temperatura dos discos de freio;
  - o círculo de forças G;
  - a altimetria da volta, com as zonas de DRS e a posição do carro.
- **Circuito**, à direita: a escolha do circuito (com bandeira e extensão; as pistas sorteadas ficam em outro grupo) e um cartão com país, extensão, curvas, desnível, sentido, zonas de DRS e a melhor volta dos pilotos comparada com a pole de referência, com a **Volta do campeão** entre as duas. **Assistir ao campeão**, ao lado de **Sortear pista**, põe sozinho na pista o campeão que vem com aquele circuito, como o **Assistir** de um piloto salvo: a faixa no alto da vista, a classificação, a rede, a telemetria e os pontos passam a ser dele, até **Voltar ao treino** (ou Esc). Numa pista sorteada o botão é **Assistir ao piloto universal**. Trocar de circuito assistindo ao campeão passa ao campeão do circuito novo, do zero (o universal numa pista sorteada).
- **Meus pilotos**, à direita, depois dos controles. **Salvar piloto** guarda o campeão do treino (o carro de mais pontos desde que o treino começou neste circuito) com um nome sorteado, como "Falcão Ligeiro 17", e diz em que circuito, com que algoritmo e em que geração ele foi treinado. Depois de salvo, o piloto corre sozinho em cada um dos doze circuitos, um pouco a cada quadro, sem parar o treino; o tempo que conta é o da última volta, já lançada. A linha dele mostra em quantos circuitos ele completa a corrida e quanto ficou, em média, acima da pole, e **Tempos conferidos** abre a volta de cada circuito. **Assistir** põe o piloto sozinho na pista, no circuito atual e em qualquer câmera, com a rede e a telemetria dele, recomeçando a corrida a cada fim, e o treino espera parado até **Voltar ao treino** (ou Esc). **Treinar a partir deste** recomeça o treino na geração 1, com esse piloto como o primeiro carro na pista, e todo piloto salvo a partir daí, até **Recomeçar do zero** ou uma nova população, mostra "Descende de" e o nome do ancestral: o atual, ou o último que ele teve, se já foi apagado. Se o campeão do treino ainda não foi salvo, **Treinar a partir deste** pede um segundo clique, em **Perder o campeão atual?**, para confirmar. Cada piloto pode ser renomeado (de 3 a 24 caracteres: letras, números, espaços ou hífens) e apagado, com um segundo clique em **Apagar mesmo?** para confirmar. Os pilotos, até 50, ficam guardados só neste navegador, e outra aba da página vê na hora o que esta salva; num navegador que não deixa a página guardar dados, eles somem ao fechar a página. Um piloto de uma versão antiga do simulador continua na lista, mas não roda mais. **Enviar ao ranking** manda o piloto ao ranking online, com o nome que ele tem aqui; o botão diz **Enviando…** enquanto o servidor corre o piloto nos doze circuitos, e a nota diz em que posição ele entrou no geral. Depois de enviado, o piloto mostra "No ranking como" e o nome que tem lá, e o botão some. Renomear um piloto enviado troca o nome no ranking também; se o servidor não responder, o nome muda só aqui, e a nota diz o que o ranking continua mostrando.
- **Ranking**, depois de Meus pilotos: os pilotos enviados por todos os visitantes, no geral (os doze circuitos) ou em um circuito, escolhido na lista, com **Atualizar** para pedir de novo. Cada linha traz a posição, o nome, o resultado (no geral, quantos circuitos completa e quanto fica acima da pole em média; num circuito, a volta e a diferença para a pole), onde, com que algoritmo e em que geração o piloto foi treinado, e "Descende de" quando ele vem de outro piloto. Os pilotos enviados deste navegador aparecem destacados, com o selo **Seu**. **Assistir** põe o piloto sozinho na pista, como um piloto salvo, com a rede dele em "REDE DO PILOTO DO RANKING", e **Treinar a partir deste** recomeça o treino a partir dele, com o mesmo segundo clique de Meus pilotos quando o campeão do treino não está salvo. Sem servidor, a seção diz "Ranking indisponível." e o resto da página segue igual.
- **Evolução por geração**, **classificação** (com as cores da pintura de cada carro; cada linha é clicável), **pontos do carro em foco** e **diário de bordo** com os marcos do treino.
- **Avisos** no alto da vista: cada marco do diário (metade da volta, primeira volta, corrida completa, nova melhor volta) aparece também ali por 4 segundos, até três de cada vez, para ser visto sem descer até o diário.
- **Mapa de batidas** no minimapa e no mapa 2D: um ponto vermelho onde cada carro bateu, rodou ou parou nas últimas seis gerações, mais apagado quanto mais antiga a geração, sempre por baixo dos carros. As curvas que a população ainda não aprendeu aparecem sozinhas. As marcas são apagadas ao trocar de circuito ou de população e ao recomeçar.
- **Carro fantasma**: a volta mais rápida do treino neste circuito, refeita pelo piloto que a marcou, corre translúcida, sincronizada com o relógio da volta do carro em foco, e os dois cruzam a linha juntos a cada volta. Na vista 3D ele tem a pintura do carro que fez a volta, clareada e sem sombra, e some quando ficaria entre a câmera e o carro em foco ou bem em cima dele (quando o carro em foco é o próprio piloto do recorde, na volta em que o marcou); nos mapas é um círculo vazado. Ele não aparece enquanto o carro em foco está fora da corrida nem depois que a volta desse carro passa do tempo do recorde, e é apagado ao trocar de circuito ou de população e ao recomeçar.
- **O carro em foco** é o líder, até um clique numa linha da classificação. A partir daí a câmera, o marcador e os sensores na vista, os mapas, a rede, a telemetria e os pontos passam a ser daquele carro, e um selo no alto da vista diz qual é. A câmera fica nele mesmo que ele saia da pista. O selo, a tecla Esc ou um novo clique na mesma linha voltam ao líder. Seguir acaba no fim da geração, e também ao trocar de circuito, de algoritmo ou de população, ou ao recomeçar.
- **Atalhos de teclado**: 1 a 5 escolhem a câmera, na ordem dos botões; espaço pausa e continua; F põe a vista em tela cheia e tira dela; Esc volta ao líder. Nenhum atalho age enquanto se digita num campo. O espaço aperta um botão só quando se chegou a ele pelo teclado (com Tab); depois de um clique com o mouse, ele pausa.
- **No celular e em telas estreitas** (abaixo de 1200 px), o circuito, o algoritmo, os controles e o cartão de primeira visita vêm depois da vista e da rede, antes da telemetria. No celular (abaixo de 640 px) a rede começa recolhida, então eles ficam logo depois da vista, e o botão **Mostrar a rede neural** a abre. Como a classificação fica bem abaixo da vista, um clique numa linha dela para seguir um carro leva a página de volta até a vista.

![Telemetria do líder em Interlagos: quinta marcha a 223 km/h com o DRS aberto, MGU-K entregando 120 kW, ainda 1,1 g de aceleração, pneus entre 83 e 96 °C](docs/telemetria.png)

## O carro e a física

O carro é um **modelo de bicicleta dinâmico** (um eixo dianteiro e um traseiro) cuja aderência vem de **quatro pneus**. A rede decide 60 vezes por segundo e a física roda em 4 subpassos por decisão (240 Hz).

| Fenômeno | Como entra no modelo |
|---|---|
| Pneus | Fórmula de Pacejka simplificada: a força lateral cresce com o ângulo de deriva até um pico (por volta de 7°) e depois cai, o que permite saídas de frente e de traseira. Atrito de pico de 1,75 na carga nominal, **caindo com a carga**: um pneu muito carregado aproveita menos cada newton a mais. |
| Carga por roda | Peso, downforce (44% na frente), transferência longitudinal (frear carrega a frente) e **transferência lateral** (a curva carrega o lado de fora). A aderência de cada eixo é a soma de dois pneus com cargas diferentes. |
| Círculo de atrito | A aderência usada para frear ou acelerar não fica disponível para fazer a curva. |
| Motor e câmbio | 620 kW do motor a combustão, limitado pela curva de fluxo de combustível do regulamento, mais 120 kW do MGU-K. Oito marchas com troca sem interrupção acima de 12 200 rpm; corte em 12 500 rpm. |
| Aerodinâmica | Arrasto com CdA de 1,5 m² e downforce com ClA de 5,0 m², 44% na frente. |
| DRS | Só abre dentro de uma zona de DRS, acima de 100 km/h, com o acelerador no fundo e pouca força lateral. Tira 18% do arrasto e 20% do downforce traseiro, o flap leva 0,2 s, e fecha quando o piloto freia, alivia ou entra na curva. Um flap que começou a fechar só reabre dentro de uma zona. |
| Freios | 52 kN com o pedal no fundo, 57% na frente, sempre limitados pela aderência. Disco frio morde menos. |
| Temperatura e desgaste dos pneus | O escorregamento e a flexão da carcaça esquentam, o ar esfria. A aderência é máxima perto de 100 °C e cai fora dessa janela; o desgaste cresce com o escorregamento e mais rápido acima de 110 °C. |
| Combustível e bateria | O consumo é proporcional à potência do motor (até 100 kg/h) e a massa do carro cai junto. A bateria de 4 MJ entrega com o pé no fundo e recupera na frenagem; abaixo de 2 MJ o MGU-K entrega menos. |
| Rampa, inclinação lateral, lombada | A gravidade freia na subida e acelera na descida; a inclinação lateral muda a carga nos pneus; no alto de uma lombada o carro fica leve, numa compressão fica pesado. |
| Direção | O mesmo movimento do volante vira menos as rodas em alta velocidade: as mãos do piloto, que usam o batente no grampo e poucos graus a 300 km/h. A velocidade de giro do volante é limitada. |

Os números que saem dessa física, medidos por `stepVehicle` em passos de 1/240 s numa pista plana com 10 kg de combustível. As acelerações são as que um acelerômetro no carro leria (pneus e ar, sem a gravidade). A aceleração parte com pneus a 80 °C e discos a 300 °C, como na saída dos boxes. A frenagem e as curvas usam pneus a 100 °C e discos a 500 °C. As faixas da última coluna são as que os testes em `tests/vehicle.test.ts` exigem:

| Medida | Darwin GP | Faixa exigida nos testes |
|---|---|---|
| 0 a 100 km/h | 2,83 s | 2,3 a 2,9 s |
| 0 a 200 km/h | 5,03 s | 4,2 a 5,4 s |
| 0 a 300 km/h | 9,37 s (445 m) | |
| Velocidade máxima, DRS fechado | 331,6 km/h | 325 a 350 km/h |
| Velocidade máxima, DRS aberto | 353,8 km/h | 10 a 25 km/h a mais |
| 100 a 0 km/h | 20,3 m | |
| 200 a 0 km/h | 60,8 m | até 65 m |
| 300 a 0 km/h | 102,3 m, pico de 5,8 g | 5 a 6 g |
| Da velocidade máxima a 0 | 114,9 m, pico de 6,5 g, dos quais 5,5 g dos pneus (o resto é o arrasto) | 5 a 6 g só dos pneus |
| Aceleração lateral sustentada a 80 km/h | 2,05 g | 1,6 a 2,3 g |
| A 150, 250 e 300 km/h | 2,75 g, 4,23 g e 5,05 g | pelo menos 4 g a 250 km/h |
| Downforce igual ao peso do carro | a 185 km/h | entre 130 e 190 km/h |

### O que é real e o que é simplificado

- **Sem ABS e sem controle de tração, mas com pé de piloto.** Um F1 não tem nenhum dos dois. Aqui o pedal nunca pede a um pneu mais do que 92% da aderência dele, o que corresponde à modulação de um piloto experiente. Sem isso o treino não converge em tempo de demonstração. A rede decide velocidade e traçado; quem dosa o pedal é essa regra.
- **Sem MGU-H.** A bateria só recarrega freando. Nos circuitos de muita reta ela pode chegar baixa à segunda volta, e aí o carro anda com menos potência elétrica do que um real.
- **As zonas de DRS são detectadas pelas retas** (curvatura baixa por pelo menos 400 m, abrindo 90 m depois da saída da curva), não copiadas das zonas oficiais. Também não existe a regra de estar a um segundo do carro da frente, porque cada carro corre sozinho.
- **A linha de largada é estimada** ao longo da reta principal: o conjunto de dados dos traçados não marca a linha.
- **O relevo vem de modelos de elevação por satélite**, suavizado, e os testes exigem que o desnível fique a menos de 35% do conhecido. Mônaco é a exceção: os modelos leem os telhados, então o perfil foi feito à mão a partir de cotas aproximadas.
- **O relevo dos satélites tem ruído, e nas retas rápidas ele foi aparado.** O modelo de elevação deixa pequenas lombadas onde a pista real é plana, e a 350 km/h uma lombada com 1 km de raio tira quase todo o peso do carro. O importador dirige cada circuito com o piloto de referência. Onde ele passa de 250 km/h e uma lombada tiraria mais de 0,45 g, o importador rebaixa o topo dela até o raio que a velocidade de cada ponto pede. A pista só desce, nunca sobe. Abaixo de 200 km/h ela fica exatamente como veio do satélite. Entre 200 e 250 km/h ela pode descer, com o limite de curva que a velocidade ali pede, para a lombada rebaixada voltar à estrada: no máximo 0,57 m, em Spielberg. Onde as duas se encontram, a rampa ainda faz uma quina: em Spielberg, aos 3612 m, a 197 km/h, ela tira 0,37 g do peso do carro, contra 0,24 g antes do corte. O desnível de cada circuito muda menos de 0,1 m, e a rampa máxima só muda em Ímola (de 10,9% para 10,7%) e no Bahrein (de 5,8% para 5,3%). Antes, a aceleração vertical caía a 0,0 g num ponto da reta principal do Bahrein, a 0,1 g em Interlagos e a 0,15 g em Spa. Agora o menor valor acima de 250 km/h é 0,57 g, em Interlagos, e o teste exige pelo menos 0,5 g.
- **Uma largura nominal por circuito**, a mesma na volta inteira. As zebras são cenário, não entram na física.
- **Sem colisão entre carros**: cada um corre sozinho, e o resultado de um piloto depende só da rede dele e do circuito.
- **Um composto de pneu.** A cor da faixa no pneu é só visual.
- **O cenário é posto por regras**, não por plantas reais dos circuitos: o lado dos boxes, as arquibancadas nas freadas mais fortes, as árvores, os prédios de Mônaco. É plausível, não é um levantamento. Mônaco não tem o túnel.

## As variáveis do carro

Cada carro carrega seu próprio estado, que a física atualiza a cada subpasso e a telemetria mostra:

| Variável | Unidade | O que mexe nela |
|---|---|---|
| `gear`, `rpm` | marcha 1 a 8, rpm | troca automática sem interrupção pela rotação |
| `throttle`, `brake` | 0 a 1 | as duas metades do pedal |
| `fuel` | kg (começa com 10) | consumo proporcional à potência do motor; a massa acompanha |
| `battery` | MJ (0 a 4) | menos o que o MGU-K entrega, mais o que recupera freando |
| `ersPower` | W | positivo entregando, negativo recuperando (até 120 kW) |
| `drs` | 0 fechado a 1 aberto | o flap, com 0,2 s de curso |
| `tyreTemp` | °C, por pneu | escorregamento e flexão esquentam, o ar esfria; começa em 80 °C |
| `tyreWear` | 0 novo a 1 gasto, por pneu | energia de escorregamento |
| `wheelLoad` | N, por pneu | peso, downforce e transferências de carga; a soma bate com peso + downforce |
| `brakeTemp` | °C, eixo dianteiro e traseiro | potência de frenagem esquenta, o duto esfria; começa em 300 °C e morde por inteiro a partir de 350 °C |
| `downforce`, `drag` | N | ½ρv² vezes a área aerodinâmica, menos o que o DRS tira |
| `ax`, `ay` | m/s² | a aceleração que um acelerômetro no carro lê: pneus, arrasto e rolamento, sem a gravidade. Zero em velocidade constante no plano |
| `tyreAx`, `tyreAy` | m/s² | só a parte dos pneus; é o que transfere carga entre os eixos e entre os lados |
| `az` | m/s² | a aceleração vertical sentida: mais numa compressão, menos numa lombada |
| `slipFront`, `slipRear` | rad | ângulo de deriva de cada eixo |

## Os sensores: o que a rede sente

Uma rede 25 → 12 → 2 (338 pesos). Toda entrada é algo que um piloto sente ou que o carro mede; nada vem do piloto de referência, do traçado ideal ou do plano de velocidades dele.

| Grupo | Entradas | Por quê |
|---|---|---|
| Visão | 9 distâncias até a borda da pista, a −90°, −45°, −20°, −8°, 0°, 8°, 20°, 45° e 90° | Os raios laterais enxergam 20 m, então um metro de desvio muda muito a leitura. O frontal enxerga 300 m, porque frear de 330 km/h leva mais de 100 m. |
| Posição | onde o carro está entre as bordas da pista (−1 na borda esquerda, +1 na direita) e o ângulo que ele faz com a pista | o que o piloto vê pelo para-brisa. Os raios só dão isso de forma indireta, e numa curva, onde as bordas fogem, nem isso |
| Corpo | velocidade, deriva (o carro andando de lado), guinada, aceleração longitudinal e lateral, posição do volante | o que o piloto sente pelo banco e pelas mãos. Uma unidade inercial mede o mesmo: as acelerações são as do acelerômetro, zero em velocidade constante |
| Mapa | a curva mais fechada entre 0 e 50 m, entre 50 e 150 m e entre 150 e 300 m à frente; rampa e inclinação lateral 50 m adiante | GPS mais a memória do circuito: o piloto sabe que curva vem aí. Só geometria, nenhuma velocidade. |
| Carro | aderência que resta nos pneus dianteiros e nos traseiros (temperatura e desgaste), DRS | o painel do carro |

**O que ela decide:** a posição do volante e a velocidade que quer naquele instante. O "pé" transforma a diferença entre a velocidade pedida e a atual em acelerador ou freio. Daí em diante tudo é física: se a rede pedir velocidade demais para a curva, o carro sai de frente ou roda.

## A pontuação

Cada geração faz uma corrida curta, como um treino classificatório: **duas voltas seguidas**, a volta de saída e a volta lançada. Cada carro corre sozinho até sair da pista, rodar, parar, estourar o tempo (as duas voltas a 15 m/s de média) ou o líder completar as duas voltas.

| Componente | Regra |
|---|---|
| Distância | 100 pontos por volta percorrida |
| Ritmo | até 80 pontos por volta **completa**, proporcional à velocidade média |
| Saída, rodada ou parada | −2 pontos |

O ritmo só conta em voltas completas de propósito. Se valesse para qualquer distância, a forma mais rápida de pontuar seria acelerar tudo e bater na primeira curva, e os carros nunca descobririam o freio.

A penalidade é pequena também de propósito. Com uma penalidade grande, um carro parado no grid (que não sai da pista) pontuava mais do que um que andava 300 m e batia, e o treino aprendia a ficar parado.

## Os circuitos

Doze circuitos, todos pelo nome popular, no comprimento oficial (o teste exige erro menor que 0,2%) e no sentido real de corrida. O piloto de referência é um programa escrito à mão, que não é uma rede. Ele calcula um traçado de curvatura mínima dentro da pista e planeja as velocidades pelos limites do próprio carro (aderência que cresce com o downforce, frenagem, tração e potência), depois segue o traçado. Ele prova que cada circuito é completável com essa física e dá aos pilotos evoluídos um tempo para perseguir.

Saída de `npm run reference` (a volta lançada é a melhor das voltas 2 e 3, partindo parado):

| Circuito | País | Extensão | Curvas | Desnível | Volta de referência | Pole (aprox.) | Diferença |
|---|---|---|---|---|---|---|---|
| Interlagos | Brasil | 4,309 km | 15 | 42 m | 79,1 s | 70 s | +13,0% |
| Monza | Itália | 5,793 km | 11 | 18 m | 85,7 s | 79 s | +8,4% |
| Spa-Francorchamps | Bélgica | 7,004 km | 19 | 105 m | 115,1 s | 101 s | +14,0% |
| Silverstone | Reino Unido | 5,891 km | 18 | 12 m | 99,8 s | 85 s | +17,4% |
| Mônaco | Mônaco | 3,337 km | 19 | 41 m | 77,4 s | 70 s | +10,5% |
| Spielberg | Áustria | 4,318 km | 10 | 69 m | 72,9 s | 64 s | +13,9% |
| Zandvoort | Países Baixos | 4,259 km | 14 | 7 m | 82,3 s | 69 s | +19,2% |
| Circuito das Américas | Estados Unidos | 5,514 km | 20 | 28 m | 109,1 s | 92 s | +18,6% |
| Barcelona | Espanha | 4,655 km | 14 | 32 m | 83,4 s | 71 s | +17,5% |
| Hungaroring | Hungria | 4,381 km | 14 | 38 m | 89,0 s | 75 s | +18,7% |
| Ímola | Itália | 4,909 km | 19 | 33 m | 84,3 s | 75 s | +12,4% |
| Bahrein | Bahrein | 5,412 km | 15 | 15 m | 99,3 s | 90 s | +10,3% |

A pole de referência é aproximada, de temporadas recentes. O piloto de referência fica de 8,4% a 19,2% acima dela, dentro da janela de −5% a +25% que o teste exige: mais rápido que a pole indicaria aderência demais. Parte da diferença vem do próprio piloto, que guarda 6% de margem de aderência e mantém o carro um metro dentro da borda. A outra parte vem da largura nominal da pista e das zebras, que aqui não contam.

No conjunto de dados de origem, o traçado de cada circuito é uma linha poligonal desenhada à mão. A suavização mexe na direção da linha, não nas posições, para não arredondar os grampos: o de Mônaco fica com 12 m de raio na linha central. A inclinação lateral fica em até 3° nas curvas, com uma exceção real: as curvas compensadas de Zandvoort, com até 19°.

**Pistas sorteadas.** O botão "Sortear pista" gera um circuito de 3 a 5 km, com relevo, compensação e às vezes uma curva invertida. O mesmo número sempre gera a mesma pista (`?track=seed-7`). "Treinar em uma e testar em outra" faz parte do projeto: troque de circuito no meio do treino e veja quanto do que os pilotos aprenderam serve no lugar novo.

## A vista 3D

![Mônaco vista da câmera aérea: o traçado entre os prédios, o porto e os iates](docs/monaco.png)

Escrita em **WebGL 2 puro, sem engine nem dependências**.

- **O carro** é um F1 em malha procedural, nas proporções reais: 5,6 m de comprimento, 2 m de largura, 3,6 m de entre-eixos, rodas de 18". Ele tem asa dianteira de vários elementos, halo, sidepods, assoalho e difusor, e asa traseira com o flap do DRS, que abre de verdade. As rodas giram e as dianteiras esterçam. Os discos brilham quando passam de uns 450 °C.
- **As pinturas** são onze esquemas de cores no espírito do grid, sem nome nem logotipo. O número do carro escolhe a pintura, então um carro mantém as cores de geração em geração.
- **A luz** vem de sol e céu, com mapa de sombras, tinta com reflexo, asfalto com granulação procedural e mapeamento de tons fílmico.
- **O cenário** muda com o lugar:
  - floresta de pinheiros nas colinas de Spa e Ímola;
  - parque em Monza, Interlagos, Silverstone, COTA, Barcelona e Hungaroring;
  - montanhas com neve atrás de Spielberg;
  - prédios, porto e iates em Mônaco;
  - dunas e mar em Zandvoort;
  - areia, pedra e torres de iluminação no Bahrein.

  Todos os circuitos têm zebras na entrada, no ápice e na saída das curvas, brita ou asfalto nas áreas de escape conforme a velocidade da curva, guard-rails, barreiras de pneus, telas de proteção e arquibancadas com público. Também têm grid de largada pintado, pórtico com as luzes, pit lane com boxes, placas de 150/100/50 m e de DRS, postos de fiscal e painéis com blocos de cor no lugar de anúncios.
- **Para caber no navegador**, o cenário é dividido em blocos que só são desenhados quando a câmera os vê. As árvores são instanciadas e ganham versão simplificada de longe. Com 120 carros em Spa, a 1600×1000, numa GPU integrada, a página acompanha o ritmo de quadros do próprio navegador nas quatro câmeras: nas medições, de 56 a 60 quadros por segundo, o mesmo que uma página vazia.

Câmeras:
- **Perseguição:** baixa e perto, como numa transmissão. A câmera atrasa um pouco em relação ao carro, que desliza no quadro nas curvas.
- **TV:** câmeras fixas na beira da pista, com zoom no carro em foco.
- **Onboard:** acima da tomada de ar, com o halo no quadro.
- **Aérea:** o circuito inteiro, girando devagar.
- **Mapa:** a vista 2D, com largada, sentido, zonas de DRS e as batidas das últimas gerações.

Sem WebGL 2, a página continua funcionando com o mapa 2D.

![Onboard no Bahrein: o halo, a reta principal, a arquibancada, as torres de iluminação e a areia](docs/bahrein-onboard.png)

## Os algoritmos

Todos falam o mesmo protocolo de dois verbos, `ask()` (quais pilotos quer testar) e `tell()` (quanto cada um pontuou). Nenhum deles sabe o que é um carro, e é por isso que dá para trocar um pelo outro no meio do treino. Quando o algoritmo é trocado, o novo recebe o campeão e a última população ordenada.

| Algoritmo | Ideia |
|---|---|
| Busca aleatória | Sorteia pilotos novos e guarda só o melhor. É a régua: quem não ganha dela não está aprendendo. |
| Subida de encosta | Um único piloto; testa variações dele com passos de três tamanhos e troca só quando alguma vai mais longe. |
| Algoritmo genético | População inteira, seleção por torneio, crossover uniforme, mutação e elitismo. |
| Estratégia evolutiva | (μ/μ_w, λ) com passo autoadaptativo: move a média da distribuição na direção dos melhores e ajusta σ sozinha. |
| Evolução diferencial | current-to-pbest/1/bin com parâmetros autoadaptativos: o desafiante de cada piloto é ele mesmo, puxado na direção de um dos melhores e empurrado pela diferença entre outros dois. A escala e a taxa de cruzamento de cada um são sorteadas em torno de médias que seguem os desafiantes que venceram. |

Nos circuitos reais, com a rede atual (25 sensores), 120 gerações e 10 seeds em cada um dos cinco circuitos testados, **a estratégia evolutiva, o algoritmo genético e a evolução diferencial aprendem de forma confiável**. A estratégia evolutiva completou a corrida nas 50 tentativas, o algoritmo genético em 49 de 50 (9 de 10 em Mônaco) e a evolução diferencial em 48 de 50 (8 de 10 em Mônaco). A subida de encosta completou 29 de 50, só 1 de 10 em Mônaco: um único piloto fica preso num ótimo local com facilidade. A busca aleatória não completou nenhuma das 50: deu uma volta em 5 delas, nunca as duas seguidas. Os números de cada circuito estão abaixo.

## Benchmark

```bash
npm run bench -- --track interlagos,spielberg,monza,spa,monaco --seeds 10 --generations 120 --workers 8
```

Cada algoritmo treina do zero em 10 seeds, com 60 carros por geração e até 120 gerações. O treino de cada seed para na primeira corrida completa (duas voltas seguidas sem sair da pista). Foram 250 treinos em 349 s, em 8 threads de um processador de desktop. O `bench` empacota o script com o Vite antes de rodar, porque assim a simulação fica bem mais rápida do que pelo `tsx`. Outras opções: `--algorithms es,genetic`, `--population`.

**Interlagos** (4309 m):

| Algoritmo | 1ª volta (sucesso) | 1ª volta (mediana ger.) | Corrida completa (sucesso) | Corrida (mediana ger.) | Melhor volta (mediana s) |
|---|---|---|---|---|---|
| Busca aleatória | 0/10 | n/a | 0/10 | n/a | n/a |
| Subida de encosta | 7/10 | 23 | 7/10 | 24 | 239.0 |
| Algoritmo genético | 10/10 | 16 | 10/10 | 17 | 232.0 |
| Estratégia evolutiva | 10/10 | 13 | 10/10 | 14 | 236.5 |
| Evolução diferencial | 10/10 | 43 | 10/10 | 51 | 244.8 |

**Spielberg** (4318 m):

| Algoritmo | 1ª volta (sucesso) | 1ª volta (mediana ger.) | Corrida completa (sucesso) | Corrida (mediana ger.) | Melhor volta (mediana s) |
|---|---|---|---|---|---|
| Busca aleatória | 2/10 | 54 | 0/10 | n/a | 298.8 |
| Subida de encosta | 8/10 | 13 | 8/10 | 16 | 221.4 |
| Algoritmo genético | 10/10 | 13 | 10/10 | 15 | 225.2 |
| Estratégia evolutiva | 10/10 | 10 | 10/10 | 10 | 220.1 |
| Evolução diferencial | 10/10 | 32 | 10/10 | 32 | 226.8 |

**Monza** (5793 m):

| Algoritmo | 1ª volta (sucesso) | 1ª volta (mediana ger.) | Corrida completa (sucesso) | Corrida (mediana ger.) | Melhor volta (mediana s) |
|---|---|---|---|---|---|
| Busca aleatória | 2/10 | 56 | 0/10 | n/a | 390.5 |
| Subida de encosta | 6/10 | 19 | 5/10 | 28 | 347.2 |
| Algoritmo genético | 10/10 | 20 | 10/10 | 23 | 289.5 |
| Estratégia evolutiva | 10/10 | 11 | 10/10 | 14 | 292.9 |
| Evolução diferencial | 10/10 | 42 | 10/10 | 49 | 301.8 |

**Spa-Francorchamps** (7004 m):

| Algoritmo | 1ª volta (sucesso) | 1ª volta (mediana ger.) | Corrida completa (sucesso) | Corrida (mediana ger.) | Melhor volta (mediana s) |
|---|---|---|---|---|---|
| Busca aleatória | 1/10 | 106 | 0/10 | n/a | 500.8 |
| Subida de encosta | 8/10 | 21 | 8/10 | 32 | 381.7 |
| Algoritmo genético | 10/10 | 21 | 10/10 | 24 | 341.2 |
| Estratégia evolutiva | 10/10 | 14 | 10/10 | 17 | 389.5 |
| Evolução diferencial | 10/10 | 80 | 10/10 | 81 | 422.6 |

**Mônaco** (3337 m):

| Algoritmo | 1ª volta (sucesso) | 1ª volta (mediana ger.) | Corrida completa (sucesso) | Corrida (mediana ger.) | Melhor volta (mediana s) |
|---|---|---|---|---|---|
| Busca aleatória | 0/10 | n/a | 0/10 | n/a | n/a |
| Subida de encosta | 1/10 | 90 | 1/10 | 90 | 185.0 |
| Algoritmo genético | 9/10 | 30 | 9/10 | 35 | 188.1 |
| Estratégia evolutiva | 10/10 | 27 | 10/10 | 37 | 203.5 |
| Evolução diferencial | 10/10 | 84 | 8/10 | 102 | 210.7 |

O que as tabelas mostram:

- **A estratégia evolutiva completa a corrida nas 50 tentativas, e o algoritmo genético e a evolução diferencial em todas as seeds de Interlagos, Spielberg, Monza e Spa.** Em Mônaco, o genético completa em 9 de 10 e a evolução diferencial em 8 de 10. Na mediana, a estratégia evolutiva completa a corrida antes em quatro dos cinco circuitos (10ª geração em Spielberg, 14ª em Interlagos e em Monza, 17ª em Spa); em Mônaco o genético chega antes, na 35ª contra a 37ª, contando as 9 seeds em que chegou.
- **Mônaco é o mais difícil**: o mais curto dos cinco, mas o mais estreito (10 m) e cheio de curvas lentas. É o único circuito onde o genético e a evolução diferencial perdem seeds, a estratégia evolutiva precisa de 37 gerações na mediana (de 10 a 17 nos outros quatro) e a subida de encosta completa a corrida em 1 seed de 10.
- **A subida de encosta funciona em boa parte das seeds**: completa a corrida em 5 a 8 de cada 10 em Interlagos, Spielberg, Monza e Spa. Com um piloto só, ela fica presa num ótimo local com facilidade, e em Mônaco quase sempre.
- **A evolução diferencial é confiável, mas lenta**: completa a corrida em 48 de 50, mas, na mediana das seeds que chegam lá, é a última em todos os circuitos, da 32ª geração em Spielberg à 102ª em Mônaco.
- **A busca aleatória não completou nenhuma corrida** em 120 gerações. Deu uma volta em 5 das 50 tentativas (2 em Spielberg, 2 em Monza e 1 em Spa), mas nunca as duas voltas seguidas: num circuito real de 3 a 7 km, com um carro de F1, o sorteio quase nunca acerta um piloto que dê a volta. Numa seed, ele pode acertar por acaso, e é por isso que a comparação usa várias seeds e reporta taxa de sucesso e mediana: uma execução de sorte não prova nada.
- **A coluna de melhor volta é a volta mais rápida que o treino viu até parar**: na geração da primeira corrida completa ou, se ela não veio, na 120ª. A mediana é só das seeds que deram pelo menos uma volta, e por isso a busca aleatória tem tempo sem ter corrida. São pilotos que acabaram de aprender a dar a volta, ainda cautelosos, não o limite do carro, e cada algoritmo para numa geração diferente, então essa coluna não ordena os algoritmos. Com mais treino eles ficam bem mais rápidos; `--full` faz cada seed treinar todas as gerações pedidas, em vez de parar na primeira corrida completa:

```bash
npm run bench -- --track interlagos --seeds 5 --generations 300 --workers 5 --algorithms es --full
```

Depois de 300 gerações da estratégia evolutiva em Interlagos, a melhor volta do treino ficou em **84,9 s** na mediana das 5 seeds, e em 82,9 s na melhor delas, contra 79,1 s do piloto de referência e uns 70 s da pole. É sem traçado calculado e sem plano de velocidades: só os sensores.

A velocidade da simulação se mede com `--timing`:

```bash
npm run bench -- --timing --algorithms es
```

O `--timing` treina a estratégia evolutiva em Interlagos até um carro completar a corrida e põe 60 cópias desse piloto para correr. Uma geração de 60 carros fazendo a corrida inteira (550,8 s de prova, porque o piloto ainda é lento) roda em **5,54 s** (mediana de cinco medições): 10,1 ms de cálculo por segundo de prova. Como o tempo depende de quanto a prova dura, é esse último número que serve para comparar.

## Campeões e piloto universal

Cada circuito real vem com um campeão já treinado, e as pistas sorteadas vêm com um piloto universal. A página continua abrindo no treino do zero: eles só correm quando alguém aperta **Assistir ao campeão** (ou **Assistir ao piloto universal**) no cartão do circuito. Todos ficam em `src/core/champions.ts`, um arquivo gerado pelos scripts abaixo.

**Como os campeões são treinados.** `npm run champions` treina cada circuito do zero com a estratégia evolutiva (`es`), 60 carros por geração e 400 gerações, em quatro seeds (1 a 4). A pontuação do treino conta o ritmo da corrida inteira, com a largada parada, mas o tempo que vale é o da volta lançada, e o carro de mais pontos nem sempre é o de volta mais rápida. Por isso, a cada geração que traz um campeão novo, ele corre sozinho no circuito, do mesmo jeito que a página confere os tempos de um piloto salvo, e fica a volta conferida mais rápida entre as dos que completaram a corrida. Entre as quatro seeds, ganha de novo a volta mais rápida (no empate, a seed menor, depois a geração mais cedo). A seed e a geração bastam para treinar o mesmo piloto de novo, e um teste refaz a volta de cada campeão e a compara com a gravada, bit a bit.

Os doze circuitos têm campeão. Os escolhidos vieram das gerações 368 a 400, quase no fim do treino: os pilotos ainda estavam melhorando.

| Circuito | Volta do campeão | Pole de referência | Diferença |
|---|---|---|---|
| Interlagos | 80,800 s | 70 s | +15,4% |
| Monza | 86,567 s | 79 s | +9,6% |
| Spa-Francorchamps | 121,367 s | 101 s | +20,2% |
| Silverstone | 103,850 s | 85 s | +22,2% |
| Mônaco | 85,633 s | 70 s | +22,3% |
| Spielberg | 72,733 s | 64 s | +13,6% |
| Zandvoort | 81,833 s | 69 s | +18,6% |
| Circuito das Américas | 112,550 s | 92 s | +22,3% |
| Barcelona | 83,517 s | 71 s | +17,6% |
| Hungaroring | 91,100 s | 75 s | +21,5% |
| Ímola | 87,900 s | 75 s | +17,2% |
| Bahrein | 98,833 s | 90 s | +9,8% |

Os campeões ficam de 9,6% (Monza) a 22,3% (Mônaco e Circuito das Américas) acima da pole. Em Spielberg, em Zandvoort e no Bahrein eles já são mais rápidos que o piloto de referência (72,7 s contra 72,9 s, 81,8 s contra 82,3 s e 98,8 s contra 99,3 s), só com os sensores.

**O piloto universal.** `npm run universal -- --holdout <circuito>` treina um piloto só em onze circuitos e deixa o décimo segundo de fora: ele só vê esse circuito na conferência. O treino também é da estratégia evolutiva com 60 carros, por 300 gerações, na seed 1. A cada geração, os mesmos 60 pilotos correm em cada um dos onze circuitos, e a pontuação de cada um é a soma das onze. Cada nova melhor soma vira candidato. No fim, cada candidato corre sozinho nos onze, e fica o melhor ali (mais circuitos completados, depois a menor diferença média para a pole), sem olhar o circuito de fora. O escolhido é conferido então nos doze circuitos e em 20 pistas sorteadas (`seed-1` a `seed-20`) em que nenhum treino correu. Ele só entra no arquivo se completar pelo menos 8 dos 12 circuitos, o de fora incluído, e se for melhor que o universal já gravado: mais pistas sorteadas completadas, depois o resultado nos doze.

Foram três rodadas, cada uma com um circuito de fora. A diferença para a pole é a média dos circuitos completados:

| Fora do treino | Circuitos completados | O de fora | Pistas sorteadas | Acima da pole, em média | Entrou |
|---|---|---|---|---|---|
| Mônaco | 11 de 12 | não completou | 20 de 20 | 61,7% | não |
| Spa-Francorchamps | 11 de 12 | não completou | 18 de 20 | 47,5% | não |
| Interlagos | 12 de 12 | completou, em 94,617 s (+35,2% sobre a pole) | 18 de 20 | 32,8% | sim |

As rodadas sem Mônaco e sem Spa completaram os onze circuitos do treino, mas não o de fora, e por isso não entraram, mesmo a sem Mônaco tendo completado as 20 pistas sorteadas. A rodada sem Interlagos completou os doze, Interlagos incluído, e é o piloto universal que vem com a página: é ele que corre nas pistas sorteadas.

**Como refazer:**

```bash
npm run champions                         # os doze circuitos, 4 seeds, 400 gerações
npm run universal -- --holdout monaco     # uma rodada por circuito de fora, 300 gerações, seed 1
npm run universal -- --holdout spa
npm run universal -- --holdout interlagos
```

Os 48 treinos dos campeões levam por volta de 1h15 em 12 threads, e cada rodada do universal, que usa uma thread por circuito do treino, uns 22 minutos. O resultado não depende do número de threads dos campeões (`--workers`) nem da ordem das rodadas do universal. Outras opções: `--track`, `--seeds` e `--generations` nos campeões; `--generations` e `--seed` no universal. Uma `BRAIN_VERSION` nova pede treinar todos de novo: um campeão de outra versão do simulador não roda mais, e a página esconde o botão até ele ser treinado de novo.

## Ranking online

Os pilotos salvos em Meus pilotos podem ir para um ranking compartilhado por todos os visitantes. Ele roda num servidor à parte, em Node.js e sem dependências, que usa o mesmo `src/core` da página; a instalação está em [server/README.md](server/README.md).

**O que conta.** A página manda só o piloto: os pesos da rede, a versão do simulador, o algoritmo, o circuito e a geração em que foi treinado, e o nome. O tempo que o navegador conferiu nunca vai junto: o servidor corre o piloto sozinho nos doze circuitos, do mesmo jeito que a página confere os tempos, e só esses tempos entram no ranking. O envio responde quando essa conta termina, entre 0,1 e 1,5 s por piloto, com alguma espera quando há uma fila.

**As duas ordens.** No geral, ganha quem completa mais circuitos; no empate, quem fica menos acima da pole, em média, nos circuitos que completou. Em cada circuito, só entram os que completam a corrida ali, pela volta lançada. Num empate, fica na frente quem chegou primeiro. Só entram pilotos da versão atual do simulador: um piloto de outra versão continua guardado, mas não se mistura.

**Repetidos e linhagem.** Duas pessoas com o mesmo link e a mesma seed treinam o mesmo cérebro, peso por peso. O servidor reconhece um cérebro que já está no ranking e responde com o piloto que já existe, sem criar outro: a nota diz "Este cérebro já estava no ranking" e o nome dele, e só quem enviou primeiro pode renomeá-lo. Um piloto que veio de **Treinar a partir deste**, num piloto do ranking ou num piloto salvo que já foi enviado, leva junto o piloto de onde veio, e o ranking mostra "Descende de". Sem isso, o servidor procura um piloto quase igual entre os que já estão lá; só uma cópia com poucas mudanças conta como descendente.

**Os limites.** Cada endereço IP envia até 10 pilotos por hora, troca nomes até 30 vezes por hora e faz até 120 outros pedidos por minuto. A página pede as 20 primeiras linhas de cada ranking, e só quando abre, quando se escolhe outro ranking, depois de um envio ou de um nome trocado e no **Atualizar**: nada a cada quadro, nada periódico. Apagar um piloto em Meus pilotos tira o piloto só da lista deste navegador; do ranking, só o administrador remove.

**Sem servidor.** Uma página sem o endereço do servidor não pede nada à rede: a seção Ranking diz "Ranking indisponível." e Meus pilotos não mostra **Enviar ao ranking**. Com o endereço e o servidor fora do ar, lento ou respondendo outra coisa, a seção diz o mesmo, o envio diz por que não foi, e o treino segue.

**Como ligar.** O endereço vem de `VITE_RANKING_API` na hora do build, absoluto, como `VITE_RANKING_API=https://ranking.exemplo.com.br npm run build`. No `npm run dev` a página já chama o servidor de `npm run server`, em `http://localhost:8787`. Na demo publicada, o endereço vem da variável `RANKING_API` do repositório (veja [Publicando a demo](#publicando-a-demo)).

## Estrutura

```
src/
  core/          simulação pura, sem DOM: pista 3D, carro de F1, sensores, rede, treino
  core/circuits/ os doze circuitos (traçado, relevo e dados de cada um)
  evolution/     os cinco algoritmos, todos com a mesma interface ask/tell
  ui/            telemetria, rede, circuito e bandeiras, gráfico de evolução, mapa 2D (Canvas 2D), textos em português e inglês
  ui/gl/         vista 3D em WebGL 2: carro, pinturas, shaders, câmeras
  ui/gl/scene/   cenário: terreno, pista, entorno, construções, vegetação, temas por circuito
  main.ts        liga a interface ao treino
server/          o servidor do ranking online: recebe os pilotos, refaz os tempos com o mesmo src/core e guarda tudo num arquivo JSON
scripts/         benchmark, piloto de referência, importador dos circuitos, gravador da corrida de ouro, etiquetas da prévia do link, e os treinos dos campeões e do piloto universal
tests/           testes com node:test; a corrida de ouro gravada fica em tests/fixtures/
docs/            imagens deste README
```

O núcleo não depende do navegador, então o mesmo código roda na página, nos testes e no benchmark.

## Determinismo

O mesmo `?seed=` reproduz o mesmo treino, e um piloto faz sempre a mesma corrida, até o último bit. Para isso, o simulador e os algoritmos não usam `Math.sin`, `Math.exp` nem as outras funções do motor de JavaScript que a especificação da linguagem deixa aproximadas: ela só pede que cheguem perto do valor exato, e cada motor pode arredondar do seu jeito. Uma diferença no último bit, repetida por milhares de passos de física, põe o carro em outro lugar. No lugar delas entram as de `src/core/fmath.ts`, montadas só com soma, subtração, multiplicação, divisão, raiz quadrada e operações exatas, como arredondar para inteiro: o padrão IEEE 754 fixa o resultado de cada uma até o último bit, e todo motor calcula igual.

Três testes seguram isso. `tests/guard.test.ts` lê o código de `src/core` e `src/evolution` e falha se uma dessas funções do motor, ou o operador `**`, aparecer ali, ou se esse código importar algo de fora dessas duas pastas. `tests/golden.test.ts` refaz uma corrida gravada, um piloto sozinho em Spielberg, e confere a posição do carro depois de cada passo, bit a bit, e também cada circuito construído; ao lado dele, `tests/golden-reference.test.ts` refaz as três voltas do piloto de referência em cada um dos doze circuitos e compara o estado final do carro, bit a bit.

`BRAIN_VERSION`, em `src/core/version.ts`, diz em qual simulador um piloto foi treinado. Quando muda a física, os sensores, a rede, os circuitos, a regra da volta, `fmath.ts`, o piloto de referência ou até a ordem das contas no simulador, ela muda junto, no mesmo commit, e a corrida é gravada de novo com `npm run golden -- --write`, que se recusa a gravar uma corrida ou um circuito diferente com a mesma versão. Os campeões de `src/core/champions.ts` também são pilotos de uma versão: quando ela muda, eles são treinados de novo, no mesmo commit, com `npm run champions` e `npm run universal`.

O que foi comparado: no Node 20 e num navegador, os dois com o motor V8, a corrida de ouro, os doze circuitos e uma pista sorteada deram exatamente os mesmos bits. O mesmo valeu para três gerações de treino com cada um dos cinco algoritmos e para as nove funções de `fmath.ts`. O SpiderMonkey, o motor de outro navegador, passou depois pela mesma comparação e deu os mesmos bits que o Node em tudo isso. O JavaScriptCore, o motor de mais um navegador, ainda não foi comparado: o que deve levar o mesmo resultado até ele é o desenho (só operações que todo motor calcula igual, e o teste que barra as outras), mas isso ainda não foi medido.

## Publicando a demo

O workflow em `.github/workflows/deploy.yml` roda os testes, gera o build e publica no GitHub Pages a cada push na `main`. Basta ativar em *Settings → Pages → Source: GitHub Actions*.

O workflow também passa ao build o endereço do site, em `SITE_URL` (terminado em `/`). Com ele, o build acrescenta à prévia do link (título, descrição) a imagem `public/og.jpg`, por endereço absoluto, e o endereço da página. Um build local sem `SITE_URL` sai sem imagem de prévia; para conferir, `SITE_URL=https://exemplo.test/darwin-gp/ npm run build`.

O endereço do servidor do ranking vem da variável do repositório `RANKING_API` (*Settings → Secrets and variables → Actions → Variables*), que o workflow passa ao build como `VITE_RANKING_API`. Enquanto ela não existe, a demo publicada mostra "Ranking indisponível." e não pede nada à rede; ligar o ranking é só criar a variável com o endereço, como `https://ranking.exemplo.com.br`, e publicar de novo. O servidor precisa aceitar a origem da página, como explica o [server/README.md](server/README.md).

## Créditos e dados

- **Traçados dos circuitos:** [bacinger/f1-circuits](https://github.com/bacinger/f1-circuits), licença MIT, fixado no commit `fda4a2f`. O importador (`npm run import:circuits`) projeta, suaviza, escala para o comprimento oficial e grava o resultado em `src/core/circuits/`. O aviso de licença completo está em [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- **Relevo:** consultado uma vez pela API pública do [Open Topo Data](https://www.opentopodata.org), suavizado e reamostrado (não é o dado bruto). As fontes, por circuito:
  - **EU-DEM v1.1**, do programa Copernicus, produzido com financiamento da União Europeia: Monza, Spa, Silverstone, Spielberg, Barcelona, Hungaroring e Ímola.
  - **SRTM** (NASA): Interlagos e Zandvoort.
  - **ASTER GDEM** (NASA e METI do Japão): Bahrein.
  - **3DEP de 1/3″ do USGS**, de domínio público nos EUA: Circuito das Américas.
  - **Mônaco:** perfil feito à mão a partir de cotas aproximadas.
- **Poles de referência:** tempos aproximados de temporadas recentes, arredondados para o segundo.
- Código escrito do zero, em TypeScript, por [brmz](https://brmz.com.br).

Licença MIT.

## Aviso

Projeto independente, feito por diversão e para estudo. **Não tem vínculo com a Fórmula 1, com a FIA nem com nenhuma equipe.** "Fórmula 1" aparece aqui só para dizer que tipo de carro é simulado. Os circuitos aparecem pelo nome popular do lugar, e as pinturas são esquemas de cores sem nome, número de equipe ou logotipo.
