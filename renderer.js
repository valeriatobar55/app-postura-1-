const video = document.getElementById('camera');
const canvas = document.getElementById('canvas');
const ctx = canvas.getContext('2d');
const postureDebugPanel = document.getElementById('postureDebugPanel');

const status = document.getElementById('status');
const statusPanel = document.getElementById('statusPanel');
const statusPill = document.getElementById('statusPill');

const btnIniciar = document.getElementById('btnIniciar');
const btnDetener = document.getElementById('btnDetener');
const monitorInfo = document.getElementById('monitorInfo');
const timerInfo = document.getElementById('timerInfo');

const inputNombre = document.getElementById('nombreUsuario');
const btnGuardarUsuario = document.getElementById('btnGuardarUsuario');
const usuarioActualText = document.getElementById('usuarioActual');
const usuarioActualTop = document.getElementById('usuarioActualTop');

const tablaHistorial = document.getElementById('tablaHistorial');
const historialBody = document.getElementById('historialBody');
const sinHistorial = document.getElementById('sinHistorial');

const totalEventos = document.getElementById('totalEventos');
const totalTiempo = document.getElementById('totalTiempo');
const ultimoEvento = document.getElementById('ultimoEvento');

const chartCanvas = document.getElementById('chartCanvas');
const chartCtx = chartCanvas.getContext('2d');

const scoreValue = document.getElementById('scoreValue');
const quickScoreValue = document.getElementById('quickScoreValue');
const scoreRing = document.getElementById('scoreRing');
const duracionSesion = document.getElementById('duracionSesion');

const issueHead = document.getElementById('issueHead');
const issueHeadValue = document.getElementById('issueHeadValue');
const issueShoulder = document.getElementById('issueShoulder');
const issueShoulderValue = document.getElementById('issueShoulderValue');
const issueClose = document.getElementById('issueClose');
const issueCloseValue = document.getElementById('issueCloseValue');

const btnGuia = document.getElementById('btnGuia');
const guideModal = document.getElementById('guideModal');
const btnCerrarGuia = document.getElementById('btnCerrarGuia');
const btnPanel = document.getElementById('btnPanel');
const infoPanel = document.getElementById('infoPanel');
const btnCerrarPanel = document.getElementById('btnCerrarPanel');

const { ipcRenderer } = require('electron');
const PostureEngine = window.PostureEngine;

let stream = null;
let poseDetector = null;
let monitoreoActivo = false;
let malaPosturaSegundos = 0;
let intervaloTiempo = null;
let intervaloAlertaVisual = null;
let procesandoPostura = false;
let usuarioIdActual = null;

let segundosSesion = 0;
let segundosBuenaPostura = 0;
let segundosMalaPosturaSesion = 0;

let contadorForwardHead = 0;
let contadorShoulderMisalignment = 0;
let contadorRoundedBackOrTrunkLean = 0;

let ultimoProblemaDetectado = {
  forwardHead: false,
  roundedBack: false,
  shoulderMisalignment: false,
  trunkLean: false
};

// =========================
// CONFIGURACIÓN
// =========================

// true = 20 segundos para pruebas
// false = 20 minutos reales
const MODO_PRUEBA = true;
const TIEMPO_LIMITE = MODO_PRUEBA ? 20 : 1200;

// Motor de postura: features numericas + reglas biomecanicas + suavizado temporal.
const posturaSmoother = PostureEngine.createTemporalSmoother({
  windowMs: 1600,
  minSamples: 8,
  badScoreThreshold: 0.62,
  problemThreshold: 0.55
});

const datasetRecorder = PostureEngine.createDatasetRecorder();
window.postureDatasetRecorder = datasetRecorder;

// =========================
// UTILIDADES
// =========================

function actualizarEstado(texto, tipo) {
  const textoCapitalizado = texto.charAt(0).toUpperCase() + texto.slice(1);
  status.textContent = textoCapitalizado;
  if (statusPanel) statusPanel.textContent = textoCapitalizado;
  statusPill.textContent = `Estado: ${texto}`;
  statusPill.className = `status-pill ${tipo}`;
}

function obtenerFrameAlerta() {
  try {
    return canvas.toDataURL('image/jpeg', 0.78);
  } catch (error) {
    console.error('No se pudo capturar el frame de alerta:', error);
    return null;
  }
}

function mostrarAlertaVisualPostura() {
  const frameInicial = obtenerFrameAlerta();
  ipcRenderer.send('mostrar-alerta', frameInicial);

  if (intervaloAlertaVisual) {
    clearInterval(intervaloAlertaVisual);
  }

  const inicio = Date.now();
  intervaloAlertaVisual = setInterval(() => {
    if (Date.now() - inicio > 8500) {
      clearInterval(intervaloAlertaVisual);
      intervaloAlertaVisual = null;
      return;
    }

    ipcRenderer.send('actualizar-alerta-postura', obtenerFrameAlerta());
  }, 180);
}

function formatearFecha(fechaTexto) {
  const fecha = new Date(fechaTexto);
  if (isNaN(fecha)) return fechaTexto;

  return fecha.toLocaleString('es-CO', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

// =========================
// CÁMARA Y MEDIAPIPE
// =========================

async function iniciarCamara() {
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false
    });

    video.srcObject = stream;

    video.onloadedmetadata = async () => {
      try {
        await video.play();
        ajustarCanvasAlVideo();
        await iniciarPose();
        actualizarEstado('cámara activa', 'buena');
      } catch (error) {
        console.error('Error al iniciar el video:', error);
        actualizarEstado('error al iniciar video', 'mala');
      }
    };
  } catch (error) {
    console.error('Error al acceder a la cámara:', error);
    actualizarEstado('no se pudo abrir la cámara', 'mala');
  }
}

function ajustarCanvasAlVideo() {
  if (video.videoWidth && video.videoHeight) {
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
  }
}

async function iniciarPose() {
  poseDetector = new Pose({
    locateFile: (file) => `node_modules/@mediapipe/pose/${file}`
  });

  poseDetector.setOptions({
    modelComplexity: 1,
    smoothLandmarks: true,
    enableSegmentation: false,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6
  });

  poseDetector.onResults(onPoseResults);
  procesarFrames();
}

function procesarFrames() {
  async function frameLoop() {
    if (video.readyState >= 2 && poseDetector) {
      await poseDetector.send({ image: video });
    }
    requestAnimationFrame(frameLoop);
  }

  frameLoop();
}

// =========================
// MOTOR DE POSTURA
// =========================

function dibujarLineasGuia(centerShoulderX, centerShoulderY, nose, centerHipX, centerHipY) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.65)';
  ctx.lineWidth = 2;

  if (nose) {
    ctx.beginPath();
    ctx.moveTo(nose.x * canvas.width, nose.y * canvas.height);
    ctx.lineTo(centerShoulderX * canvas.width, centerShoulderY * canvas.height);
    ctx.stroke();
  }

  if (centerHipX !== null && centerHipY !== null) {
    ctx.beginPath();
    ctx.moveTo(centerShoulderX * canvas.width, centerShoulderY * canvas.height);
    ctx.lineTo(centerHipX * canvas.width, centerHipY * canvas.height);
    ctx.stroke();
  }

  ctx.restore();
}

function dibujarDebugPostura(featureResult, classification, temporalState) {
  if (!postureDebugPanel) return;

  const features = featureResult.features || {};
  const problems = temporalState.problems || classification.problems || {};

  postureDebugPanel.innerHTML = `
    <div class="debug-title">metricas</div>
    <div class="debug-row">
      <span class="debug-label">3D</span>
      <span class="debug-value">${featureResult.hasWorldLandmarks ? 'world' : 'normal'}</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Head Z</span>
      <span class="debug-value">${(features.head_forward_z_norm || 0).toFixed(3)}</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Back Z</span>
      <span class="debug-value">${(features.slouch_z_norm || 0).toFixed(3)}</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Score</span>
      <span class="debug-value">${Math.round((temporalState.avgBadScore || classification.badScore || 0) * 100)}%</span>
    </div>
    <div class="debug-row">
      <span class="debug-label">Flags</span>
      <span class="debug-value">FH:${problems.forwardHead ? 'si' : 'no'} RB:${problems.roundedBack ? 'si' : 'no'} SH:${problems.shoulderMisalignment ? 'si' : 'no'} TR:${problems.trunkLean ? 'si' : 'no'}</span>
    </div>
  `;
}

function onPoseResults(results) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (results.image) {
    ctx.drawImage(results.image, 0, 0, canvas.width, canvas.height);
  }

  if (!results.poseLandmarks) {
    if (monitoreoActivo) {
      actualizarEstado('no se detecta el cuerpo', 'neutral');
      procesandoPostura = false;
    }
    return;
  }

  drawConnectors(ctx, results.poseLandmarks, POSE_CONNECTIONS, {
    color: '#22c55e',
    lineWidth: 2
  });

  drawLandmarks(ctx, results.poseLandmarks, {
    color: '#ef4444',
    lineWidth: 1,
    radius: 4
  });

  if (!monitoreoActivo) return;

  const featureResult = PostureEngine.extractPostureFeatures(results);

  if (!featureResult.valid) {
    actualizarEstado('puntos insuficientes', 'neutral');
    procesandoPostura = false;
    return;
  }

  const classification = PostureEngine.classifyPostureFrame(featureResult);
  const temporalState = posturaSmoother.update(classification);
  window.lastPostureAnalysis = {
    features: featureResult.features,
    classification,
    temporalState,
    hasWorldLandmarks: featureResult.hasWorldLandmarks
  };

  ultimoProblemaDetectado = temporalState.problems;

  const points = featureResult.points;
  dibujarLineasGuia(
    points.shoulderCenter.x,
    points.shoulderCenter.y,
    points.nose,
    points.hipCenter ? points.hipCenter.x : null,
    points.hipCenter ? points.hipCenter.y : null
  );
  dibujarDebugPostura(featureResult, classification, temporalState);
  datasetRecorder.addSample(featureResult, classification);

  if (temporalState.badPosture) {
    actualizarEstado('mala postura detectada', 'mala');
    procesandoPostura = true;
  } else {
    actualizarEstado(temporalState.ready ? 'buena postura' : 'calibrando postura', 'buena');
    procesandoPostura = false;
  }
}

// =========================
// USUARIO
// =========================

async function guardarUsuario() {
  const nombre = inputNombre.value.trim();

  if (!nombre) {
    alert('Escribe un nombre');
    return;
  }

  try {
    const id = await ipcRenderer.invoke('guardar-usuario', nombre);
    usuarioIdActual = id;

    usuarioActualText.textContent = `Usuario actual: ${nombre}`;
    usuarioActualTop.textContent = `Usuario: ${nombre}`;

    await cargarHistorial();
    alert('Usuario guardado correctamente');
  } catch (error) {
    console.error('Error al guardar usuario:', error);
    alert('No se pudo guardar el usuario');
  }
}

// =========================
// MONITOREO
// =========================

function iniciarMonitoreo() {
  if (monitoreoActivo) return;

  if (!usuarioIdActual) {
    alert('Debes guardar un usuario primero');
    return;
  }

  monitoreoActivo = true;
  procesandoPostura = false;
  malaPosturaSegundos = 0;

  segundosSesion = 0;
  segundosBuenaPostura = 0;
  segundosMalaPosturaSesion = 0;

  contadorForwardHead = 0;
  contadorShoulderMisalignment = 0;
  contadorRoundedBackOrTrunkLean = 0;

  posturaSmoother.reset();
  datasetRecorder.clear();

  monitorInfo.textContent = 'Activo';
  timerInfo.textContent = '0 seg';
  duracionSesion.textContent = '0 min';

  actualizarEstado('monitoreando postura', 'neutral');
  actualizarScore();
  actualizarProblemasComunes();

  intervaloTiempo = setInterval(() => {
    segundosSesion++;

    if (procesandoPostura) {
      malaPosturaSegundos++;
      segundosMalaPosturaSesion++;

      if (ultimoProblemaDetectado.forwardHead) contadorForwardHead++;
      if (ultimoProblemaDetectado.shoulderMisalignment) contadorShoulderMisalignment++;
      if (ultimoProblemaDetectado.roundedBack || ultimoProblemaDetectado.trunkLean) {
        contadorRoundedBackOrTrunkLean++;
      }

      timerInfo.textContent = `${malaPosturaSegundos} seg`;

      if (malaPosturaSegundos >= TIEMPO_LIMITE) {
        actualizarEstado('alerta por mala postura', 'mala');

        mostrarAlertaVisualPostura();
        ipcRenderer.send('guardar-evento', {
          usuario_id: usuarioIdActual,
          tiempo: malaPosturaSegundos
        });

        malaPosturaSegundos = 0;
        timerInfo.textContent = '0 seg';

        setTimeout(() => {
          cargarHistorial();
        }, 500);
      }
    } else {
      segundosBuenaPostura++;
    }

    duracionSesion.textContent = `${Math.floor(segundosSesion / 60)} min`;
    actualizarScore();
    actualizarProblemasComunes();
  }, 1000);
}

function detenerMonitoreo() {
  monitoreoActivo = false;
  procesandoPostura = false;

  if (intervaloTiempo) {
    clearInterval(intervaloTiempo);
    intervaloTiempo = null;
  }

  monitorInfo.textContent = 'Detenido';
  timerInfo.textContent = '0 seg';
  actualizarEstado('monitoreo detenido', 'neutral');
}

function actualizarScore() {
  if (segundosSesion === 0) {
    scoreValue.textContent = '100%';
    if (quickScoreValue) quickScoreValue.textContent = '100%';
    scoreRing.style.background =
      'conic-gradient(#22c55e 0deg 360deg, #fca5a5 360deg 360deg)';
    return;
  }

  const porcentajeBueno = Math.round((segundosBuenaPostura / segundosSesion) * 100);
  const gradosBuenos = (porcentajeBueno / 100) * 360;

  scoreValue.textContent = `${porcentajeBueno}%`;
  if (quickScoreValue) quickScoreValue.textContent = `${porcentajeBueno}%`;
  scoreRing.style.background =
    `conic-gradient(#22c55e 0deg ${gradosBuenos}deg, #fca5a5 ${gradosBuenos}deg 360deg)`;
}

function actualizarProblemasComunes() {
  const total = segundosSesion || 1;

  const headPct = Math.round((contadorForwardHead / total) * 100);
  const shoulderPct = Math.round((contadorShoulderMisalignment / total) * 100);
  const closePct = Math.round((contadorRoundedBackOrTrunkLean / total) * 100);

  issueHead.style.width = `${headPct}%`;
  issueHeadValue.textContent = `${headPct}%`;

  issueShoulder.style.width = `${shoulderPct}%`;
  issueShoulderValue.textContent = `${shoulderPct}%`;

  issueClose.style.width = `${closePct}%`;
  issueCloseValue.textContent = `${closePct}%`;
}

// =========================
// HISTORIAL Y GRÁFICA
// =========================

function actualizarResumen(eventos) {
  totalEventos.textContent = eventos.length;

  const sumaTiempo = eventos.reduce((acc, evento) => {
    return acc + Number(evento.tiempo_mala_postura || 0);
  }, 0);

  totalTiempo.textContent = `${sumaTiempo} seg`;

  if (eventos.length > 0) {
    ultimoEvento.textContent = formatearFecha(eventos[0].fecha);
  } else {
    ultimoEvento.textContent = 'Sin datos';
  }
}

function dibujarGrafica(eventos) {
  chartCtx.clearRect(0, 0, chartCanvas.width, chartCanvas.height);

  const datos = eventos.slice(0, 7).reverse();

  if (datos.length === 0) {
    chartCtx.fillStyle = '#6b7280';
    chartCtx.font = '18px Arial';
    chartCtx.textAlign = 'center';
    chartCtx.fillText('No hay datos para graficar', chartCanvas.width / 2, chartCanvas.height / 2);
    return;
  }

  const padding = 50;
  const chartWidth = chartCanvas.width - padding * 2;
  const chartHeight = chartCanvas.height - padding * 2;

  const maxValor = Math.max(...datos.map(d => Number(d.tiempo_mala_postura)), 10);
  const bloque = chartWidth / datos.length;
  const barWidth = bloque * 0.6;
  const gap = bloque * 0.4;

  chartCtx.strokeStyle = '#d1d5db';
  chartCtx.lineWidth = 1;

  chartCtx.beginPath();
  chartCtx.moveTo(padding, padding);
  chartCtx.lineTo(padding, padding + chartHeight);
  chartCtx.lineTo(padding + chartWidth, padding + chartHeight);
  chartCtx.stroke();

  chartCtx.fillStyle = '#111827';
  chartCtx.font = '12px Arial';
  chartCtx.textAlign = 'right';

  for (let i = 0; i <= 5; i++) {
    const valor = Math.round((maxValor / 5) * i);
    const y = padding + chartHeight - (chartHeight / 5) * i;

    chartCtx.fillText(valor, padding - 8, y + 4);

    chartCtx.strokeStyle = '#f3f4f6';
    chartCtx.beginPath();
    chartCtx.moveTo(padding, y);
    chartCtx.lineTo(padding + chartWidth, y);
    chartCtx.stroke();
  }

  datos.forEach((evento, index) => {
    const valor = Number(evento.tiempo_mala_postura);
    const alturaBarra = (valor / maxValor) * chartHeight;

    const x = padding + index * bloque + gap / 2;
    const y = padding + chartHeight - alturaBarra;

    chartCtx.fillStyle = '#22c55e';
    chartCtx.fillRect(x, y, barWidth, alturaBarra);

    chartCtx.fillStyle = '#111827';
    chartCtx.textAlign = 'center';
    chartCtx.font = '12px Arial';
    chartCtx.fillText(`${valor}`, x + barWidth / 2, y - 8);

    chartCtx.fillStyle = '#6b7280';
    chartCtx.fillText(`#${evento.id}`, x + barWidth / 2, padding + chartHeight + 18);
  });
}

async function cargarHistorial() {
  try {
    const eventos = await ipcRenderer.invoke('obtener-eventos');

    historialBody.innerHTML = '';

    if (!eventos || eventos.length === 0) {
      tablaHistorial.style.display = 'none';
      sinHistorial.style.display = 'block';
      actualizarResumen([]);
      dibujarGrafica([]);
      return;
    }

    tablaHistorial.style.display = 'table';
    sinHistorial.style.display = 'none';

    eventos.forEach((evento) => {
      const fila = document.createElement('tr');

      fila.innerHTML = `
        <td>${evento.id}</td>
        <td>${evento.usuario_nombre || 'Sin nombre'}</td>
        <td>${evento.tiempo_mala_postura}</td>
        <td>${formatearFecha(evento.fecha)}</td>
      `;

      historialBody.appendChild(fila);
    });

    actualizarResumen(eventos);
    dibujarGrafica(eventos);
  } catch (error) {
    console.error('Error al cargar historial:', error);
  }
}

// =========================
// GUÍA
// =========================

function abrirGuia() {
  guideModal.style.display = 'flex';
}

function cerrarGuia() {
  guideModal.style.display = 'none';
}

// =========================
// PANEL LATERAL
// =========================

function abrirPanel() {
  infoPanel.classList.add('open');
  btnPanel.textContent = '-';
  btnPanel.setAttribute('aria-label', 'Cerrar panel de datos');
  btnPanel.setAttribute('title', 'Cerrar panel de datos');
}

function cerrarPanel() {
  infoPanel.classList.remove('open');
  btnPanel.textContent = '+';
  btnPanel.setAttribute('aria-label', 'Abrir panel de datos');
  btnPanel.setAttribute('title', 'Abrir panel de datos');
}

function alternarPanel() {
  if (infoPanel.classList.contains('open')) {
    cerrarPanel();
  } else {
    abrirPanel();
  }
}

// =========================
// EVENTOS
// =========================

btnGuardarUsuario.addEventListener('click', guardarUsuario);
btnIniciar.addEventListener('click', iniciarMonitoreo);
btnDetener.addEventListener('click', detenerMonitoreo);

btnGuia.addEventListener('click', abrirGuia);
btnCerrarGuia.addEventListener('click', cerrarGuia);
btnPanel.addEventListener('click', alternarPanel);
btnCerrarPanel.addEventListener('click', cerrarPanel);

guideModal.addEventListener('click', (e) => {
  if (e.target === guideModal) {
    cerrarGuia();
  }
});

// =========================
// INICIO
// =========================

iniciarCamara();
cargarHistorial();
