'use strict';

const ACTUALIZAR_CADA_MS = 30 * 1000;
const VELOCIDAD_REPETICION = 60;
const PASO_REPETICION_MS = 250;
const VISTA_INICIAL = { centro: [4.6, -74.1], zoom: 6 };

const NOMBRES_NIVEL = {
  SEGURO: 'Seguro', PRECAUCION: 'Precaución', PELIGRO: 'Peligro',
  SIN_DATOS: 'Sin datos', FUERA_DE_ZONA: 'Fuera de la zona'
};

const sistema = { radioPeligroKm: 10, radioPrecaucionKm: 20, ventanaMinutos: 30, zona: null, ultimoDato: null };

let pestanaActual = 'vivo';
let punto = null;
let temporizadorVivo = null;
let capaZona = null;
let versionVivo = 0;
let versionRepeticion = 0;
let versionSemaforo = 0;
let versionHistorial = 0;
let versionCalculadora = 0;
let versionCurva = 0;
const repeticion = { rayos: [], desde: 0, hasta: 0, momento: 0, pasos: 0, temporizador: null };

const mapa = L.map('mapa', { preferCanvas: true }).setView(VISTA_INICIAL.centro, VISTA_INICIAL.zoom);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 18,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
}).addTo(mapa);

const capaRayos = L.layerGroup().addTo(mapa);
const capaPunto = L.layerGroup().addTo(mapa);

mapa.on('click', evento => elegirPunto(evento.latlng.lat, evento.latlng.lng, 'mapa'));

function ventanaMs() {
  return sistema.ventanaMinutos * 60 * 1000;
}

async function cargarSistema() {
  const datos = await pedirJson('/api/sistema');
  const cambiaronRadios = datos.radioPeligroKm !== sistema.radioPeligroKm
    || datos.radioPrecaucionKm !== sistema.radioPrecaucionKm;
  Object.assign(sistema, datos);

  if (!capaZona && sistema.zona) {
    const { latMin, latMax, lonMin, lonMax } = sistema.zona;
    capaZona = L.rectangle([[latMin, lonMin], [latMax, lonMax]], {
      color: '#475569', weight: 1, dashArray: '4 6', fill: false, interactive: false
    }).addTo(mapa);
  }
  elemento('vivo-ventana').textContent = sistema.ventanaMinutos;
  elemento('leyenda-ventana').textContent = sistema.ventanaMinutos;
  elemento('leyenda-peligro').textContent = `${sistema.radioPeligroKm} km: peligro`;
  elemento('leyenda-precaucion').textContent = `${sistema.radioPrecaucionKm} km: precaución`;
  if (cambiaronRadios && punto) {
    dibujarPunto();
  }
}

function prepararRayos(rayos) {
  for (const rayo of rayos) {
    rayo.ms = Date.parse(rayo.fechaHoraUtc);
  }
  return rayos;
}

function dibujarRayos(rayos, momento) {
  capaRayos.clearLayers();
  let dibujados = 0;
  for (const rayo of rayos) {
    const edad = momento - rayo.ms;
    if (edad < 0 || edad > ventanaMs()) {
      continue;
    }
    const opacidad = 1 - 0.85 * (edad / ventanaMs());
    L.circleMarker([rayo.latitud, rayo.longitud], {
      radius: 5, weight: 1, color: '#7c2d12', opacity: opacidad,
      fillColor: '#f59e0b', fillOpacity: opacidad, interactive: false
    }).addTo(capaRayos);
    dibujados++;
  }
  return dibujados;
}

function dibujarVistaPrevia(rayos) {
  capaRayos.clearLayers();
  for (const rayo of rayos) {
    L.circleMarker([rayo.latitud, rayo.longitud], {
      radius: 2, weight: 0, fillColor: '#64748b', fillOpacity: 0.5, interactive: false
    }).addTo(capaRayos);
  }
}

function dibujarPunto() {
  capaPunto.clearLayers();
  L.circle([punto.lat, punto.lon], {
    radius: sistema.radioPrecaucionKm * 1000, color: '#ca8a04', weight: 2, dashArray: '6 6', fill: false, interactive: false
  }).addTo(capaPunto);
  L.circle([punto.lat, punto.lon], {
    radius: sistema.radioPeligroKm * 1000, color: '#dc2626', weight: 2, dashArray: '6 6', fill: false, interactive: false
  }).addTo(capaPunto);
  L.circleMarker([punto.lat, punto.lon], {
    radius: 7, color: '#ffffff', weight: 2, fillColor: '#2563eb', fillOpacity: 1, interactive: false
  }).addTo(capaPunto);
}

function elegirPunto(lat, lon, origen) {
  punto = { lat, lon, origen };
  dibujarPunto();

  const descripcion = (origen === 'gps') ? 'Tu ubicación' : 'Punto';
  elemento('punto-texto').textContent = `${descripcion}: ${lat.toFixed(3)}, ${lon.toFixed(3)}`;

  if (pestanaActual === 'vivo') {
    semaforoConsultando();
    actualizarSemaforo(null);
  } else if (pestanaActual === 'historial') {
    cargarHistorial();
  } else if (repeticion.rayos.length > 0) {
    semaforoConsultando();
    actualizarSemaforo(repeticion.momento);
  }
}

function semaforoConsultando() {
  semaforoSinDatos('Consultando…', '');
}

function usarMiUbicacion() {
  if (!navigator.geolocation) {
    elemento('punto-texto').textContent = 'Ubicación no disponible';
    return;
  }
  elemento('punto-texto').textContent = 'Buscando tu ubicación…';
  navigator.geolocation.getCurrentPosition(
    posicion => {
      const { latitude, longitude } = posicion.coords;
      elegirPunto(latitude, longitude, 'gps');
      mapa.setView([latitude, longitude], 9);
    },
    () => {
      elemento('punto-texto').textContent = 'Ubicación no disponible';
    },
    { timeout: 10000, maximumAge: 5 * 60 * 1000 });
}

async function actualizarSemaforo(momento) {
  const version = ++versionSemaforo;
  if (!punto) {
    semaforoSinDatos('Sin punto', '');
    return;
  }
  const parametros = new URLSearchParams({ lat: punto.lat, lon: punto.lon });
  if (momento) {
    parametros.set('momento', new Date(momento).toISOString());
  }
  try {
    const evaluacion = await pedirJson('/api/riesgo?' + parametros);
    if (version !== versionSemaforo) {
      return;
    }
    mostrarSemaforo(evaluacion, momento || relojDemo(), version);
  } catch (error) {
    if (version === versionSemaforo) {
      semaforoSinDatos('Riesgo no disponible', 'Sin conexión con el servidor');
      mostrarError(error);
    }
  }
}

function mostrarSemaforo(evaluacion, momento, version) {
  elemento('semaforo').dataset.nivel = evaluacion.nivel;
  elemento('semaforo-nivel').textContent = NOMBRES_NIVEL[evaluacion.nivel];
  elemento('semaforo-mensaje').textContent = evaluacion.mensaje;
  elemento('semaforo-detalle').textContent = detalleDelSemaforo(evaluacion, momento);
  elemento('semaforo-campo').textContent = '';
  if (evaluacion.distanciaKm !== null) {
    mostrarCampoEstimado(evaluacion.distanciaKm, version);
  }
}

function detalleDelSemaforo(evaluacion, momento) {
  switch (evaluacion.nivel) {
    case 'PELIGRO':
    case 'PRECAUCION':
      return `Detección más cercana a ${decimal(evaluacion.distanciaKm, 1)} km, `
        + `${hace(Date.parse(evaluacion.rayoMasCercano.fechaHoraUtc), momento)}.`;
    case 'SEGURO':
      return `Ninguna detección a menos de ${sistema.radioPrecaucionKm} km en los últimos `
        + `${sistema.ventanaMinutos} min.`;
    case 'SIN_DATOS':
      return evaluacion.ultimoDato
        ? `Último dato del satélite: ${hace(Date.parse(evaluacion.ultimoDato), momento)}.`
        : 'Sin datos del satélite para este momento.';
    case 'FUERA_DE_ZONA':
      return 'Zona vigilada: Colombia continental.';
    default:
      return '';
  }
}

function hace(ms, momento) {
  const minutos = Math.floor((momento - ms) / 60000);
  return (minutos < 1) ? 'hace menos de 1 min' : `hace ${numero(minutos)} min`;
}

async function mostrarCampoEstimado(distanciaKm, version) {
  try {
    const campo = await calcularCampo(distanciaKm);
    if (version !== versionSemaforo) {
      return;
    }
    elemento('semaforo-campo').textContent =
      `Campo estimado: ≈ ${entero(campo.campoVm)} V/m (${veces(campo.vecesBuenTiempo)} × buen tiempo) · `
      + `σ ≈ ${notacionCientifica(campo.sigmaCm2)} C/m²`;
  } catch {
    elemento('semaforo-campo').textContent = '';
  }
}

function semaforoSinDatos(titulo, mensaje) {
  elemento('semaforo').dataset.nivel = 'NINGUNO';
  elemento('semaforo-nivel').textContent = titulo;
  elemento('semaforo-mensaje').textContent = mensaje;
  elemento('semaforo-detalle').textContent = '';
  elemento('semaforo-campo').textContent = '';
}

async function actualizarVivo() {
  const version = versionVivo;
  try {
    await cargarSistema();
    if (version !== versionVivo) {
      return;
    }
    const rayos = prepararRayos(await pedirJson(`/api/rayos?minutos=${sistema.ventanaMinutos}`));
    if (version !== versionVivo) {
      return;
    }
    const ahora = relojDemo();
    elemento('vivo-conteo').textContent = numero(dibujarRayos(rayos, ahora));
    elemento('vivo-hora').textContent = sistema.ultimoDato
      ? `${horaLocal(Date.parse(sistema.ultimoDato))} (${hace(Date.parse(sistema.ultimoDato), ahora)})`
      : 'sin datos';
    ocultarError();
    await actualizarSemaforo(null);
  } catch (error) {
    if (version === versionVivo) {
      elemento('vivo-hora').textContent = 'sin conexión con el servidor';
      if (punto) {
        semaforoSinDatos('Riesgo no disponible', 'Sin conexión con el servidor');
      }
      mostrarError(error);
    }
  }
}

function iniciarVivo() {
  detenerVivo();
  actualizarVivo();
  temporizadorVivo = setInterval(actualizarVivo, ACTUALIZAR_CADA_MS);
}

function detenerVivo() {
  versionVivo++;
  clearInterval(temporizadorVivo);
  temporizadorVivo = null;
}

async function cargarHistorial() {
  const version = ++versionHistorial;
  if (!punto) {
    elemento('historial-total').textContent = 'Sin punto';
    return;
  }
  elemento('historial-total').textContent = 'Cargando…';
  try {
    const parametros = new URLSearchParams({ lat: punto.lat, lon: punto.lon, radioKm: sistema.radioPrecaucionKm });
    const historial = await pedirJson('/api/historial?' + parametros);
    if (version !== versionHistorial) {
      return;
    }
    elemento('historial-total').textContent = textoHistorial(historial);
    dibujarBarras('barras-mes', historial.porMes.map(m => ({
      etiqueta: nombreMes(m.mes),
      valor: m.rayos,
      cobertura: m.coberturaPorcentaje,
      sinDatos: m.coberturaPorcentaje === 0 && m.rayos === 0
    })));
    dibujarBarras('barras-hora', historial.porHora.map((valor, hora) => ({ etiqueta: String(hora), valor })));
    elemento('historial-nota').textContent =
      `Cobertura de datos: ${decimal(historial.coberturaPorcentaje, 1)} % · hora de Colombia`;
  } catch (error) {
    if (version === versionHistorial) {
      mostrarError(error);
    }
  }
}

function textoHistorial(historial) {
  if (!historial.datosDesde) {
    return 'Sin datos guardados';
  }
  return `${numero(historial.total)} rayos a menos de ${historial.radioKm} km en ${historial.dias} días`;
}

function dibujarBarras(idContenedor, datos) {
  const maximo = Math.max(1, ...datos.map(dato => dato.valor));
  const barras = datos.map(dato => {
    const barra = document.createElement('div');
    barra.className = dato.sinDatos ? 'barra barra-sin-datos' : 'barra';
    barra.title = dato.sinDatos
      ? `${dato.etiqueta}: sin datos del satélite`
      : `${dato.etiqueta}: ${numero(dato.valor)} rayos`
        + (dato.cobertura !== undefined ? ` (con datos del ${decimal(dato.cobertura, 1)} % del mes)` : '');

    const valor = document.createElement('span');
    valor.className = 'barra-valor';
    valor.textContent = dato.sinDatos ? 'sin datos' : numero(dato.valor);

    const relleno = document.createElement('div');
    relleno.className = 'barra-relleno';
    relleno.style.height = `${(100 * dato.valor) / maximo}%`;

    const etiqueta = document.createElement('span');
    etiqueta.className = 'barra-etiqueta';
    etiqueta.textContent = dato.etiqueta;

    barra.append(valor, relleno, etiqueta);
    return barra;
  });
  elemento(idContenedor).replaceChildren(...barras);
}

function leerRango() {
  const desde = elemento('rep-desde').value;
  const hasta = elemento('rep-hasta').value;
  if (!desde || !hasta) {
    estadoRepeticion('Falta el rango de fechas');
    return null;
  }
  const desdeMs = new Date(desde).getTime();
  const hastaMs = new Date(hasta).getTime();
  if (desdeMs >= hastaMs) {
    estadoRepeticion('El inicio debe ser antes del fin');
    return null;
  }
  guardarEnNavegador('rango', { desde, hasta });
  return { desdeMs, hastaMs, desde: new Date(desdeMs).toISOString(), hasta: new Date(hastaMs).toISOString() };
}

async function importarTormenta() {
  const rango = leerRango();
  if (!rango) {
    return;
  }
  elemento('rep-importar').disabled = true;
  elemento('rep-cargar').disabled = true;
  estadoRepeticion('Importando…');
  try {
    const parametros = new URLSearchParams({ desde: rango.desde, hasta: rango.hasta });
    const resultado = await pedirJson('/api/admin/importar?' + parametros, { method: 'POST' });
    estadoRepeticion(textoImportacion(resultado));
  } catch (error) {
    estadoRepeticion('No se pudo importar: ' + error.message);
  } finally {
    elemento('rep-importar').disabled = false;
    elemento('rep-cargar').disabled = false;
  }
}

function textoImportacion(resultado) {
  if (resultado.completa) {
    return `Importación completa: ${numero(resultado.archivosNuevos)} archivos nuevos, ${numero(resultado.rayosEnElRango)} rayos`;
  }
  if (resultado.archivosFallidos > 0) {
    return `Importación incompleta: faltan ${numero(resultado.archivosFallidos)} archivos`;
  }
  if (resultado.archivosListados === 0) {
    return 'Sin archivos de la NOAA para ese rango';
  }
  return `Cobertura parcial: ${decimal(resultado.coberturaPorcentaje, 1)} % del rango`;
}

async function cargarRepeticion() {
  pausarRepeticion();
  const rango = leerRango();
  if (!rango) {
    return;
  }
  const version = ++versionRepeticion;
  estadoRepeticion('Cargando…');
  try {
    const desdeConVentana = new Date(rango.desdeMs - ventanaMs()).toISOString();
    const parametros = new URLSearchParams({ desde: desdeConVentana, hasta: rango.hasta });
    const rayos = prepararRayos(await pedirJson('/api/repeticion?' + parametros));
    if (version !== versionRepeticion) {
      return;
    }
    repeticion.rayos = rayos;
    repeticion.desde = rango.desdeMs;
    repeticion.hasta = rango.hastaMs;
    repeticion.momento = rango.desdeMs;
    repeticion.pasos = 0;

    const hayRayos = repeticion.rayos.length > 0;
    elemento('rep-reproducir').disabled = !hayRayos;
    elemento('rep-reiniciar').disabled = !hayRayos;
    elemento('rep-hora').textContent = hayRayos ? fechaHoraLocal(repeticion.momento) : '–';
    elemento('rep-progreso').value = 0;
    estadoRepeticion(hayRayos ? `${numero(repeticion.rayos.length)} rayos cargados` : 'Sin rayos guardados en ese rango');
    if (pestanaActual !== 'repeticion') {
      return;
    }
    if (!hayRayos) {
      capaRayos.clearLayers();
      semaforoSinDatos('Sin tormenta', '');
      return;
    }
    dibujarVistaPrevia(repeticion.rayos);
    mapa.fitBounds(repeticion.rayos.map(rayo => [rayo.latitud, rayo.longitud]), { padding: [20, 20] });
    if (punto) {
      semaforoConsultando();
    }
    actualizarSemaforo(repeticion.momento);
  } catch (error) {
    if (version === versionRepeticion) {
      estadoRepeticion('No se pudo cargar: ' + error.message);
    }
  }
}

function alternarRepeticion() {
  if (repeticion.temporizador) {
    pausarRepeticion();
  } else {
    reproducirRepeticion();
  }
}

function reproducirRepeticion() {
  if (repeticion.momento >= repeticion.hasta) {
    repeticion.momento = repeticion.desde;
  }
  repeticion.temporizador = setInterval(avanzarRepeticion, PASO_REPETICION_MS);
  elemento('rep-reproducir').textContent = '⏸ Pausa';
  estadoRepeticion('Reproduciendo ×60');
}

function pausarRepeticion() {
  if (repeticion.temporizador) {
    estadoRepeticion('En pausa');
  }
  clearInterval(repeticion.temporizador);
  repeticion.temporizador = null;
  elemento('rep-reproducir').textContent = '▶ Reproducir ×60';
}

function avanzarRepeticion() {
  repeticion.momento = Math.min(repeticion.momento + PASO_REPETICION_MS * VELOCIDAD_REPETICION, repeticion.hasta);
  repeticion.pasos++;
  mostrarHoraRepeticion();
  dibujarRayos(repeticion.rayos, repeticion.momento);

  const seAcabo = repeticion.momento >= repeticion.hasta;
  const pasosPorSegundo = 1000 / PASO_REPETICION_MS;
  if (repeticion.pasos % pasosPorSegundo === 0 || seAcabo) {
    actualizarSemaforo(repeticion.momento);
  }
  if (seAcabo) {
    pausarRepeticion();
    estadoRepeticion('Fin de la repetición');
  }
}

function reiniciarRepeticion() {
  pausarRepeticion();
  repeticion.momento = repeticion.desde;
  repeticion.pasos = 0;
  dibujarVistaPrevia(repeticion.rayos);
  mostrarHoraRepeticion();
  actualizarSemaforo(repeticion.momento);
}

function mostrarHoraRepeticion() {
  elemento('rep-hora').textContent = fechaHoraLocal(repeticion.momento);
  elemento('rep-progreso').value = (repeticion.momento - repeticion.desde) / (repeticion.hasta - repeticion.desde);
}

function estadoRepeticion(texto) {
  elemento('rep-estado').textContent = texto;
}

function prepararRangoInicial() {
  const guardado = leerDelNavegador('rango');
  if (guardado) {
    elemento('rep-desde').value = guardado.desde;
    elemento('rep-hasta').value = guardado.hasta;
    return;
  }
  elemento('rep-hasta').value = aValorFechaLocal(new Date(servidorDemo.repeticion.hasta));
  elemento('rep-desde').value = aValorFechaLocal(new Date(servidorDemo.repeticion.desde));
}

const PICTOGRAMAS = {
  'Campo eléctrico': '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M13 24h22a6 6 0 0 0 0-12a9 9 0 0 0-17-2a7 7 0 0 0-5 14z"/>'
    + '<path d="M16 30v9M24 30v9M32 30v9M13 36l3 3 3-3M21 36l3 3 3-3M29 36l3 3 3-3"/></svg>',
  'Ley de Gauss': '<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="5" y="14" width="38" height="28" rx="7" stroke-dasharray="3 3"/>'
    + '<path d="M11 33l4-8h18l4 8v4H11z"/><circle cx="17" cy="37" r="3"/><circle cx="31" cy="37" r="3"/></svg>',
  'Ley de Coulomb': '<svg viewBox="0 0 48 48" aria-hidden="true"><path d="M24 8l9 13h-5l7 11H13l7-11h-5z"/>'
    + '<path d="M24 32v9"/><path d="M36 6v6M33 9h6"/></svg>',
  'Superficies equipotenciales': '<svg viewBox="0 0 48 48" aria-hidden="true"><ellipse cx="24" cy="36" rx="20" ry="7"/>'
    + '<ellipse cx="24" cy="36" rx="12" ry="4"/><ellipse cx="24" cy="36" rx="5" ry="1.6"/><path d="M27 4l-7 13h7l-5 13"/></svg>',
  'Cargas eléctricas': '<svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="16" cy="24" r="9"/><circle cx="32" cy="24" r="9"/>'
    + '<path d="M12 24h8M16 20v8M28 24h8"/></svg>'
};
const ESCENA = { xNube: 120, xMaxima: 600, ySuelo: 160, yMedida: 148, flechaMinima: 18, flechaMaxima: 92 };
const CURVA = { x0: 80, x1: 620, y0: 32, y1: 128 };
const DISTANCIA_MAXIMA_KM = 30;
let recomendacionesCargadas = false;
let curvaActual = null;

async function cargarFisica() {
  if (!recomendacionesCargadas) {
    try {
      const recomendaciones = await pedirJson('/api/fisica/recomendaciones');
      elemento('recomendaciones').replaceChildren(...recomendaciones.map(crearRecomendacion));
      recomendacionesCargadas = true;
    } catch (error) {
      mostrarError(error);
    }
  }
  await actualizarCurva();
  actualizarCalculadora();
}

function crearRecomendacion(recomendacion) {
  const item = document.createElement('li');
  item.className = 'ley';
  const icono = document.createElement('div');
  icono.className = 'ley-icono';
  icono.innerHTML = PICTOGRAMAS[recomendacion.ley] || '';
  const nombre = document.createElement('p');
  nombre.className = 'ley-nombre';
  nombre.textContent = recomendacion.ley;
  const consejo = document.createElement('p');
  consejo.className = 'ley-consejo';
  consejo.textContent = recomendacion.consejo;
  const explicacion = document.createElement('p');
  explicacion.className = 'ley-explicacion';
  explicacion.textContent = recomendacion.explicacion;
  item.append(icono, nombre, consejo, explicacion);
  return item;
}

function calcularCampo(distanciaKm, cargaC, alturaKm) {
  const parametros = new URLSearchParams({ distanciaKm });
  if (cargaC !== undefined) {
    parametros.set('cargaC', cargaC);
  }
  if (alturaKm !== undefined) {
    parametros.set('alturaKm', alturaKm);
  }
  return pedirJson('/api/fisica/campo?' + parametros);
}

function leerNube() {
  const cargaC = Number(elemento('calc-carga').value);
  const alturaKm = Number(elemento('calc-altura').value);
  return (cargaC > 0 && alturaKm > 0) ? { cargaC, alturaKm } : null;
}

async function actualizarCalculadora() {
  const version = ++versionCalculadora;
  const distanciaKm = Number(elemento('calc-distancia').value);
  elemento('calc-distancia-valor').textContent = `${decimal(distanciaKm, 1)} km`;
  moverPunto(distanciaKm);
  const nube = leerNube();
  if (!nube) {
    for (const id of ['calc-campo', 'calc-veces', 'calc-sigma']) {
      elemento(id).textContent = '–';
    }
    return;
  }
  try {
    const campo = await calcularCampo(distanciaKm, nube.cargaC, nube.alturaKm);
    if (version !== versionCalculadora) {
      return;
    }
    elemento('calc-campo').textContent = entero(campo.campoVm);
    elemento('calc-veces').textContent = veces(campo.vecesBuenTiempo);
    elemento('calc-sigma').textContent = notacionCientifica(campo.sigmaCm2);
    dibujarCampo(distanciaKm, campo.campoVm);
  } catch (error) {
    mostrarError(error);
  }
}

function xDeLaEscena(distanciaKm) {
  return ESCENA.xNube + (ESCENA.xMaxima - ESCENA.xNube) * distanciaKm / DISTANCIA_MAXIMA_KM;
}

function moverPunto(distanciaKm) {
  const x = xDeLaEscena(distanciaKm);
  atributos('escena-p', { cx: x });
  atributos('escena-p-texto', { x });
  atributos('escena-linea-nube', { x2: x });
  atributos('escena-linea-imagen', { x2: x });
  atributos('escena-campo', { x1: x, x2: x });
  atributos('escena-d', { x2: Math.max(x - 4, ESCENA.xNube + 4) });
  atributos('escena-d-texto', { x: (ESCENA.xNube + x) / 2 });
  elemento('escena-d-texto').textContent = (distanciaKm >= 2) ? `d = ${decimal(distanciaKm, 1)} km` : '';
}

function dibujarCampo(distanciaKm, campoVm) {
  const x = xDeLaEscena(distanciaKm);
  const maximo = curvaActual ? curvaActual[0].campoVm : campoVm;
  const proporcion = Math.min(1, campoVm / maximo);
  const largo = ESCENA.flechaMinima + (ESCENA.flechaMaxima - ESCENA.flechaMinima) * proporcion;
  atributos('escena-campo', { x1: x, x2: x, y2: ESCENA.ySuelo - largo });
  atributos('escena-e-texto', { x: x + 8, y: ESCENA.ySuelo - largo + 12 });
  marcarEnCurva(distanciaKm, campoVm);
}

async function actualizarCurva() {
  const version = ++versionCurva;
  const nube = leerNube();
  if (!nube) {
    return;
  }
  try {
    const parametros = new URLSearchParams({ cargaC: nube.cargaC, alturaKm: nube.alturaKm, hastaKm: DISTANCIA_MAXIMA_KM });
    const puntos = await pedirJson('/api/fisica/curva?' + parametros);
    if (version !== versionCurva) {
      return;
    }
    curvaActual = puntos;
    dibujarCurva(puntos);
  } catch (error) {
    mostrarError(error);
  }
}

function xDeLaCurva(distanciaKm) {
  return CURVA.x0 + (CURVA.x1 - CURVA.x0) * distanciaKm / DISTANCIA_MAXIMA_KM;
}

function yDeLaCurva(campoVm) {
  return CURVA.y1 - (CURVA.y1 - CURVA.y0) * campoVm / curvaActual[0].campoVm;
}

function dibujarCurva(puntos) {
  const linea = puntos
    .map((punto, i) => `${i === 0 ? 'M' : 'L'}${xDeLaCurva(punto.distanciaKm).toFixed(1)} ${yDeLaCurva(punto.campoVm).toFixed(1)}`)
    .join(' ');
  elemento('curva-linea').setAttribute('d', linea);
  elemento('curva-area').setAttribute('d', `${linea} L${CURVA.x1} ${CURVA.y1} L${CURVA.x0} ${CURVA.y1} Z`);
  elemento('curva-maximo').textContent = `${entero(puntos[0].campoVm)} V/m`;
}

function marcarEnCurva(distanciaKm, campoVm) {
  if (!curvaActual) {
    return;
  }
  const x = xDeLaCurva(distanciaKm);
  atributos('curva-punto', { cx: x, cy: yDeLaCurva(campoVm) });
  atributos('curva-guia', { x1: x, x2: x });
}

function atributos(id, valores) {
  const nodo = elemento(id);
  for (const [nombre, valor] of Object.entries(valores)) {
    nodo.setAttribute(nombre, valor);
  }
}

function alCambiarLaNube() {
  actualizarCurva().then(actualizarCalculadora);
}

function cambiarPestana(nombre) {
  pestanaActual = nombre;
  versionSemaforo++;
  versionHistorial++;
  for (const boton of document.querySelectorAll('[data-pestana]')) {
    boton.setAttribute('aria-selected', String(boton.dataset.pestana === nombre));
  }
  for (const panel of document.querySelectorAll('.panel-pestana')) {
    panel.hidden = (panel.id !== 'panel-' + nombre);
  }
  const sinMapa = (nombre === 'fisica');
  document.querySelector('.contenido').classList.toggle('sin-mapa', sinMapa);
  elemento('bloque-punto').hidden = sinMapa;
  elemento('semaforo').hidden = (nombre === 'historial' || sinMapa);

  detenerVivo();
  pausarRepeticion();
  if (sinMapa) {
    cargarFisica();
    return;
  }
  mapa.invalidateSize();

  capaRayos.clearLayers();
  if (nombre === 'repeticion') {
    if (repeticion.rayos.length > 0) {
      dibujarRayos(repeticion.rayos, repeticion.momento);
      if (punto) {
        semaforoConsultando();
      }
      actualizarSemaforo(repeticion.momento);
    } else {
      semaforoSinDatos('Sin tormenta', '');
    }
  } else {
    if (punto) {
      semaforoConsultando();
    }
    iniciarVivo();
    if (nombre === 'historial') {
      cargarHistorial();
    }
  }
}

function elemento(id) {
  return document.getElementById(id);
}

async function pedirJson(direccion, opciones) {
  const respuesta = await fetch(direccion, opciones);
  if (!respuesta.ok) {
    let motivo = `el servidor respondió ${respuesta.status}`;
    try {
      const cuerpo = await respuesta.json();
      if (cuerpo.message) {
        motivo = cuerpo.message;
      }
    } catch {
    }
    throw new Error(motivo);
  }
  return respuesta.json();
}

function mostrarError(error) {
  elemento('aviso').textContent = 'Error del servidor: ' + error.message;
  elemento('aviso').hidden = false;
}

function ocultarError() {
  elemento('aviso').hidden = true;
}

function numero(valor) {
  return valor.toLocaleString('es-CO');
}

function entero(valor) {
  return Math.round(valor).toLocaleString('es-CO');
}

function decimal(valor, cifras) {
  return valor.toLocaleString('es-CO', { minimumFractionDigits: cifras, maximumFractionDigits: cifras });
}

function veces(valor) {
  return (valor >= 10) ? entero(valor) : decimal(valor, 1);
}

function notacionCientifica(valor) {
  const [mantisa, exponente] = valor.toExponential(2).split('e');
  const superindices = { '-': '⁻', '+': '', 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹' };
  const exponenteBonito = [...exponente].map(caracter => superindices[caracter]).join('');
  return `${mantisa.replace('.', ',')} × 10${exponenteBonito}`;
}

function horaLocal(ms) {
  return new Date(ms).toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function fechaHoraLocal(ms) {
  return new Date(ms).toLocaleString('es-CO', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

function nombreMes(texto) {
  const [anio, mes] = texto.split('-').map(Number);
  return new Date(anio, mes - 1, 1).toLocaleDateString('es-CO', { month: 'short', year: 'numeric' });
}

function aValorFechaLocal(fecha) {
  const dos = valor => String(valor).padStart(2, '0');
  return `${fecha.getFullYear()}-${dos(fecha.getMonth() + 1)}-${dos(fecha.getDate())}`
    + `T${dos(fecha.getHours())}:${dos(fecha.getMinutes())}`;
}

function guardarEnNavegador(clave, valor) {
  try {
    localStorage.setItem('rayoalerta-demo.' + clave, JSON.stringify(valor));
  } catch {
  }
}

function leerDelNavegador(clave) {
  try {
    return JSON.parse(localStorage.getItem('rayoalerta-demo.' + clave));
  } catch {
    return null;
  }
}

for (const boton of document.querySelectorAll('[data-pestana]')) {
  boton.addEventListener('click', () => cambiarPestana(boton.dataset.pestana));
}
elemento('boton-gps').addEventListener('click', usarMiUbicacion);
elemento('rep-importar').addEventListener('click', importarTormenta);
elemento('rep-cargar').addEventListener('click', cargarRepeticion);
elemento('rep-reproducir').addEventListener('click', alternarRepeticion);
elemento('rep-reiniciar').addEventListener('click', reiniciarRepeticion);
elemento('calc-distancia').addEventListener('input', actualizarCalculadora);
for (const id of ['calc-carga', 'calc-altura']) {
  elemento(id).addEventListener('input', alCambiarLaNube);
}

prepararRangoInicial();
cambiarPestana('vivo');
usarMiUbicacion();
