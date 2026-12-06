'use strict';

const servidorDemo = (() => {
  const CONFIGURACION = {
    radioPeligroKm: 10,
    radioPrecaucionKm: 20,
    ventanaMinutos: 30,
    coberturaMinima: 0.9,
    retrasoMaximoMinutos: 5,
    zona: { latMin: -4.5, latMax: 12.8, lonMin: -79.3, lonMax: -66.5 },
    desfaseColombiaMs: -5 * 3600 * 1000
  };
  const SEGUNDOS_POR_ARCHIVO = 20;
  const RADIO_TIERRA_KM = 6371;
  const KM_POR_GRADO = 2 * Math.PI * RADIO_TIERRA_KM / 360;
  const K = 8.99e9;
  const EPSILON_0 = 8.85e-12;
  const CAMPO_BUEN_TIEMPO_VM = 100;
  const PUNTOS_CURVA = 60;
  const MINUTOS_MAXIMOS = 1440;
  const HORAS_MAXIMAS_REPETICION = 6;
  const VIVO = { desde: Date.parse(DATOS_DEMO.vivo.desde), hasta: Date.parse(DATOS_DEMO.vivo.hasta) };
  const MENSAJES = {
    SEGURO: 'Sin actividad eléctrica cerca',
    PRECAUCION: 'Actividad eléctrica cerca',
    PELIGRO: 'Busca refugio ahora',
    SIN_DATOS: 'Sin datos recientes del satélite',
    FUERA_DE_ZONA: 'Fuera de la zona vigilada'
  };
  const RECOMENDACIONES = [
    {
      consejo: 'Si la app marca peligro o escuchas truenos, busca refugio de inmediato.',
      ley: 'Campo eléctrico',
      explicacion: 'La nube crea un campo capaz de romper el aire (unos 3 millones de V/m) hasta a 16 km.'
    },
    {
      consejo: 'Refúgiate en un edificio sólido o en un carro con techo metálico.',
      ley: 'Ley de Gauss',
      explicacion: 'Dentro de un conductor cerrado el campo es cero: la descarga recorre la cubierta.'
    },
    {
      consejo: 'No te quedes bajo un árbol aislado ni en lugares altos.',
      ley: 'Ley de Coulomb',
      explicacion: 'La nube atrae carga opuesta hacia lo alto y puntiagudo, donde el campo es más intenso.'
    },
    {
      consejo: 'No te acuestes en el suelo y mantén los pies juntos.',
      ley: 'Superficies equipotenciales',
      explicacion: 'El potencial baja en anillos alrededor del impacto: entre pies separados pasa corriente.'
    },
    {
      consejo: 'Espera al menos 30 minutos después del último trueno antes de salir.',
      ley: 'Cargas eléctricas',
      explicacion: 'El hielo y el granizo separan cargas en la nube, y sigue cargada mientras se aleja.'
    }
  ];

  const base = Date.parse(DATOS_DEMO.base);
  const cantidad = DATOS_DEMO.tiempos.length;
  const tiempos = new Float64Array(cantidad);
  const latitudes = new Float64Array(cantidad);
  const longitudes = new Float64Array(cantidad);
  let acumulado = 0;
  for (let i = 0; i < cantidad; i++) {
    acumulado += DATOS_DEMO.tiempos[i];
    tiempos[i] = base + acumulado;
    latitudes[i] = DATOS_DEMO.latitudes[i] / 100000;
    longitudes[i] = DATOS_DEMO.longitudes[i] / 100000;
  }
  const inicios = [];
  for (const [primero, seguidos] of DATOS_DEMO.archivos) {
    for (let j = 0; j < seguidos; j++) {
      inicios.push(base + (primero + j) * SEGUNDOS_POR_ARCHIVO * 1000);
    }
  }
  const finDeDatos = inicios[inicios.length - 1] + SEGUNDOS_POR_ARCHIVO * 1000;
  const cargaDeLaPagina = Date.now();

  function reloj() {
    return VIVO.desde + (Date.now() - cargaDeLaPagina) % (VIVO.hasta - VIVO.desde);
  }

  function primeroDesde(lista, valor) {
    let bajo = 0;
    let alto = lista.length;
    while (bajo < alto) {
      const medio = (bajo + alto) >> 1;
      if (lista[medio] < valor) {
        bajo = medio + 1;
      } else {
        alto = medio;
      }
    }
    return bajo;
  }

  function primeroDespues(lista, valor) {
    let bajo = 0;
    let alto = lista.length;
    while (bajo < alto) {
      const medio = (bajo + alto) >> 1;
      if (lista[medio] <= valor) {
        bajo = medio + 1;
      } else {
        alto = medio;
      }
    }
    return bajo;
  }

  function calcularDistanciaKm(latitud1, longitud1, latitud2, longitud2) {
    const radianes = grados => grados * Math.PI / 180;
    const diferenciaLat = radianes(latitud2 - latitud1);
    const diferenciaLon = radianes(longitud2 - longitud1);
    const a = Math.sin(diferenciaLat / 2) ** 2
      + Math.cos(radianes(latitud1)) * Math.cos(radianes(latitud2)) * Math.sin(diferenciaLon / 2) ** 2;
    return 2 * RADIO_TIERRA_KM * Math.asin(Math.min(1, Math.sqrt(a)));
  }

  function rayo(i) {
    return {
      fechaHoraUtc: new Date(tiempos[i]).toISOString(),
      latitud: latitudes[i],
      longitud: longitudes[i],
      energia: null,
      archivo: 'GLM-L2-LCFA'
    };
  }

  function buscarEntre(desde, hasta) {
    const lista = [];
    for (let i = primeroDesde(tiempos, desde), fin = primeroDespues(tiempos, hasta); i < fin; i++) {
      lista.push(rayo(i));
    }
    return lista;
  }

  function buscarCerca(latitud, longitud, radioKm, desde, hasta) {
    const cercanos = [];
    for (let i = primeroDesde(tiempos, desde), fin = primeroDespues(tiempos, hasta); i < fin; i++) {
      const distancia = calcularDistanciaKm(latitud, longitud, latitudes[i], longitudes[i]);
      if (distancia < radioKm) {
        cercanos.push({ indice: i, distancia });
      }
    }
    return cercanos;
  }

  function ultimoInicioHasta(momento) {
    const posicion = primeroDespues(inicios, momento);
    return (posicion > 0) ? inicios[posicion - 1] : null;
  }

  function contarInicios(desde, hasta) {
    return primeroDesde(inicios, hasta) - primeroDesde(inicios, desde);
  }

  function aTexto(ms) {
    return (ms === null) ? null : new Date(ms).toISOString();
  }

  function contieneZona(latitud, longitud) {
    const { latMin, latMax, lonMin, lonMax } = CONFIGURACION.zona;
    return latitud >= latMin && latitud <= latMax && longitud >= lonMin && longitud <= lonMax;
  }

  function vigila(latitud, longitud) {
    const margenLat = CONFIGURACION.radioPrecaucionKm / KM_POR_GRADO;
    const margenLon = CONFIGURACION.radioPrecaucionKm / (KM_POR_GRADO * Math.cos(latitud * Math.PI / 180));
    return contieneZona(latitud - margenLat, longitud - margenLon)
      && contieneZona(latitud + margenLat, longitud + margenLon);
  }

  function hayDatosSuficientes(momento, ultimoDato) {
    const limiteReciente = momento - CONFIGURACION.retrasoMaximoMinutos * 60000;
    if (ultimoDato === null || ultimoDato < limiteReciente) {
      return false;
    }
    const desde = momento - CONFIGURACION.ventanaMinutos * 60000;
    const esperados = Math.floor((limiteReciente - desde) / 1000 / SEGUNDOS_POR_ARCHIVO);
    return contarInicios(desde, limiteReciente) >= Math.ceil(CONFIGURACION.coberturaMinima * esperados);
  }

  function sinDeteccion(nivel, ultimoDato) {
    return { nivel, distanciaKm: null, rayoMasCercano: null, mensaje: MENSAJES[nivel], ultimoDato: aTexto(ultimoDato) };
  }

  function evaluar(latitud, longitud, momento) {
    const ultimoDato = ultimoInicioHasta(momento);
    if (!vigila(latitud, longitud)) {
      return sinDeteccion('FUERA_DE_ZONA', ultimoDato);
    }
    const desde = momento - CONFIGURACION.ventanaMinutos * 60000;
    let masCercano = null;
    for (const candidato of buscarCerca(latitud, longitud, CONFIGURACION.radioPrecaucionKm, desde, momento)) {
      if (masCercano === null || candidato.distancia < masCercano.distancia) {
        masCercano = candidato;
      }
    }
    if (masCercano !== null) {
      const nivel = (masCercano.distancia < CONFIGURACION.radioPeligroKm) ? 'PELIGRO' : 'PRECAUCION';
      return {
        nivel,
        distanciaKm: masCercano.distancia,
        rayoMasCercano: rayo(masCercano.indice),
        mensaje: MENSAJES[nivel],
        ultimoDato: aTexto(ultimoDato)
      };
    }
    return sinDeteccion(hayDatosSuficientes(momento, ultimoDato) ? 'SEGURO' : 'SIN_DATOS', ultimoDato);
  }

  function calcularCampo(distanciaKm, cargaC, alturaKm) {
    const d = distanciaKm * 1000;
    const h = alturaKm * 1000;
    const campo = 2 * K * cargaC * h / Math.pow(h * h + d * d, 1.5);
    return { campoVm: campo, vecesBuenTiempo: campo / CAMPO_BUEN_TIEMPO_VM, sigmaCm2: EPSILON_0 * campo };
  }

  function mesLocal(ms) {
    const fecha = new Date(ms + CONFIGURACION.desfaseColombiaMs);
    return { anio: fecha.getUTCFullYear(), mes: fecha.getUTCMonth() + 1 };
  }

  function textoMes({ anio, mes }) {
    return `${anio}-${String(mes).padStart(2, '0')}`;
  }

  function inicioDelMes(anio, mes) {
    return Date.UTC(anio, mes - 1, 1) - CONFIGURACION.desfaseColombiaMs;
  }

  function cobertura(desde, hasta) {
    const esperados = Math.floor((hasta - desde) / 1000 / SEGUNDOS_POR_ARCHIVO);
    if (esperados === 0) {
      return 0;
    }
    const porcentaje = 100 * contarInicios(desde, hasta) / esperados;
    return Math.round(Math.min(100, porcentaje) * 10) / 10;
  }

  function historial(latitud, longitud, radioKm, dias, momento) {
    const hasta = momento;
    const desde = hasta - dias * 86400000;
    const cercanos = buscarCerca(latitud, longitud, radioKm, desde, hasta);
    const datosDesde = inicios.length > 0 ? inicios[0] : null;

    const porMes = new Map();
    if (datosDesde !== null && datosDesde < hasta) {
      let { anio, mes } = mesLocal(Math.max(datosDesde, desde));
      const ultimo = mesLocal(hasta);
      while (anio < ultimo.anio || (anio === ultimo.anio && mes <= ultimo.mes)) {
        porMes.set(textoMes({ anio, mes }), 0);
        mes++;
        if (mes > 12) {
          mes = 1;
          anio++;
        }
      }
    }
    const porHora = new Array(24).fill(0);
    for (const { indice } of cercanos) {
      const clave = textoMes(mesLocal(tiempos[indice]));
      porMes.set(clave, (porMes.get(clave) || 0) + 1);
      porHora[new Date(tiempos[indice] + CONFIGURACION.desfaseColombiaMs).getUTCHours()]++;
    }
    const meses = [...porMes.keys()].sort().map(clave => {
      const [anio, mes] = clave.split('-').map(Number);
      const inicio = Math.max(inicioDelMes(anio, mes), desde);
      const fin = Math.min(inicioDelMes(mes === 12 ? anio + 1 : anio, mes === 12 ? 1 : mes + 1), hasta);
      return { mes: clave, rayos: porMes.get(clave), coberturaPorcentaje: inicio < fin ? cobertura(inicio, fin) : 0 };
    });
    return {
      radioKm, dias, total: cercanos.length, porMes: meses, porHora,
      datosDesde: aTexto(datosDesde), coberturaPorcentaje: cobertura(desde, hasta)
    };
  }

  function errorDeLaPeticion(motivo, estado = 400) {
    const error = new Error(motivo);
    error.estado = estado;
    return error;
  }

  function numero(parametros, nombre, porDefecto) {
    const texto = parametros.get(nombre);
    if (texto === null || texto === '') {
      if (porDefecto === undefined) {
        throw errorDeLaPeticion(`Falta el parámetro ${nombre}`);
      }
      return porDefecto;
    }
    const valor = Number(texto);
    if (!Number.isFinite(valor)) {
      throw errorDeLaPeticion(`${nombre} debe ser un número`);
    }
    return valor;
  }

  function momentoOpcional(parametros, nombre, porDefecto) {
    const texto = parametros.get(nombre);
    if (!texto) {
      return porDefecto;
    }
    const valor = Date.parse(texto);
    if (Number.isNaN(valor)) {
      throw errorDeLaPeticion(`${nombre} debe ser una fecha ISO-8601`);
    }
    return valor;
  }

  function validarPosicion(latitud, longitud) {
    if (latitud < -90 || latitud > 90 || longitud < -180 || longitud > 180) {
      throw errorDeLaPeticion('lat debe estar entre -90 y 90, y lon entre -180 y 180');
    }
  }

  function validarNube(cargaC, alturaKm) {
    if (cargaC <= 0 || cargaC > 1000) {
      throw errorDeLaPeticion('cargaC debe ser mayor que 0 y como máximo 1000');
    }
    if (alturaKm <= 0 || alturaKm > 20) {
      throw errorDeLaPeticion('alturaKm debe ser mayor que 0 y como máximo 20');
    }
  }

  const RUTAS = {
    'GET /api/sistema': () => ({
      radioPeligroKm: CONFIGURACION.radioPeligroKm,
      radioPrecaucionKm: CONFIGURACION.radioPrecaucionKm,
      ventanaMinutos: CONFIGURACION.ventanaMinutos,
      zona: CONFIGURACION.zona,
      ultimoDato: aTexto(ultimoInicioHasta(reloj())),
      cargaInicialTerminada: true
    }),
    'GET /api/riesgo': parametros => {
      const latitud = numero(parametros, 'lat');
      const longitud = numero(parametros, 'lon');
      validarPosicion(latitud, longitud);
      return evaluar(latitud, longitud, momentoOpcional(parametros, 'momento', reloj()));
    },
    'GET /api/rayos': parametros => {
      const minutos = numero(parametros, 'minutos', 30);
      if (minutos < 1 || minutos > MINUTOS_MAXIMOS) {
        throw errorDeLaPeticion(`minutos debe estar entre 1 y ${MINUTOS_MAXIMOS}`);
      }
      const hasta = momentoOpcional(parametros, 'momento', reloj());
      return buscarEntre(hasta - minutos * 60000, hasta);
    },
    'GET /api/repeticion': parametros => {
      const desde = momentoOpcional(parametros, 'desde', null);
      const hasta = momentoOpcional(parametros, 'hasta', null);
      if (desde === null || hasta === null) {
        throw errorDeLaPeticion('Faltan desde y hasta');
      }
      if (desde >= hasta) {
        throw errorDeLaPeticion('desde debe ser anterior a hasta');
      }
      if (hasta - desde > HORAS_MAXIMAS_REPETICION * 3600000) {
        throw errorDeLaPeticion(`Máximo ${HORAS_MAXIMAS_REPETICION} horas por repetición`);
      }
      return buscarEntre(desde, hasta);
    },
    'GET /api/historial': parametros => {
      const latitud = numero(parametros, 'lat');
      const longitud = numero(parametros, 'lon');
      const radioKm = numero(parametros, 'radioKm', 20);
      const dias = numero(parametros, 'dias', 90);
      validarPosicion(latitud, longitud);
      if (radioKm <= 0 || radioKm > 100 || dias < 1 || dias > 365) {
        throw errorDeLaPeticion('radioKm va de 0 a 100 y dias de 1 a 365');
      }
      return historial(latitud, longitud, radioKm, dias, momentoOpcional(parametros, 'momento', finDeDatos));
    },
    'GET /api/fisica/campo': parametros => {
      const distanciaKm = numero(parametros, 'distanciaKm');
      const cargaC = numero(parametros, 'cargaC', 20);
      const alturaKm = numero(parametros, 'alturaKm', 5);
      if (distanciaKm < 0 || distanciaKm > 100) {
        throw errorDeLaPeticion('distanciaKm va de 0 a 100');
      }
      validarNube(cargaC, alturaKm);
      return calcularCampo(distanciaKm, cargaC, alturaKm);
    },
    'GET /api/fisica/curva': parametros => {
      const cargaC = numero(parametros, 'cargaC', 20);
      const alturaKm = numero(parametros, 'alturaKm', 5);
      const hastaKm = numero(parametros, 'hastaKm', 30);
      validarNube(cargaC, alturaKm);
      if (hastaKm <= 0 || hastaKm > 100) {
        throw errorDeLaPeticion('hastaKm debe ser mayor que 0 y como máximo 100');
      }
      const puntos = [];
      for (let i = 0; i <= PUNTOS_CURVA; i++) {
        const distanciaKm = hastaKm * i / PUNTOS_CURVA;
        puntos.push({ distanciaKm, campoVm: calcularCampo(distanciaKm, cargaC, alturaKm).campoVm });
      }
      return puntos;
    },
    'GET /api/fisica/recomendaciones': () => RECOMENDACIONES,
    'POST /api/admin/importar': () => {
      throw errorDeLaPeticion('Esta herramienta solo se puede usar desde el computador donde corre RayoAlerta', 403);
    }
  };

  function responder(metodo, ruta, parametros) {
    const manejador = RUTAS[`${metodo} ${ruta}`];
    if (!manejador) {
      throw errorDeLaPeticion('No encontrado', 404);
    }
    return manejador(parametros);
  }

  const fetchDelNavegador = window.fetch.bind(window);
  window.fetch = async (direccion, opciones) => {
    const url = new URL(String(direccion), window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith('/api/')) {
      return fetchDelNavegador(direccion, opciones);
    }
    const metodo = ((opciones && opciones.method) || 'GET').toUpperCase();
    const encabezados = { 'Content-Type': 'application/json' };
    try {
      const cuerpo = responder(metodo, url.pathname, url.searchParams);
      return new Response(JSON.stringify(cuerpo), { status: 200, headers: encabezados });
    } catch (error) {
      return new Response(JSON.stringify({ message: error.message }), { status: error.estado || 500, headers: encabezados });
    }
  };

  return {
    reloj,
    responder,
    repeticion: { desde: Date.parse(DATOS_DEMO.repeticion.desde), hasta: Date.parse(DATOS_DEMO.repeticion.hasta) }
  };
})();

function relojDemo() {
  return servidorDemo.reloj();
}
