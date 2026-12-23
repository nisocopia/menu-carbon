/* ============================================================
   AVISO.JS  —  Que el celular avise aunque esté guardado

   El aviso sonoro de estacion.js solo suena con la pantalla encendida
   y la aplicación a la vista. No es un descuido: si Android congela la
   aplicación no queda nada corriendo que pueda sonar, y no hay manera
   de arreglarlo desde la página.

   Lo único que despierta un celular dormido es un aviso que llegue de
   fuera. Este archivo hace UNA cosa: que este aparato quede apuntado
   para recibirlos. Quien los manda es el portero (portero/portero.mjs).

   LO QUE SE GUARDA
   ----------------
   Al aceptar, el navegador entrega tres cosas:

     endpoint  la dirección de buzón que Google le dio a ESTE aparato
     p256dh    su clave pública
     auth      un secreto compartido

   Con las dos últimas se cifra cada aviso, así que ni Google puede
   leer lo que dice. Se guardan en la nube bajo el papel de quien
   entró — cocina, parrilla, mesero — que es lo que después permite
   avisar solo a quien le toca.
   ============================================================ */

const Aviso = (() => {

    const cfg = (typeof PUSH !== 'undefined') ? PUSH : {};

    /** ¿Este local tiene los avisos montados y este navegador sabe? */
    const posible = () => !!(cfg.clave)
        && typeof navigator !== 'undefined'
        && 'serviceWorker' in navigator
        && 'PushManager' in window
        && typeof Notification !== 'undefined';

    /**
     * En qué estado está esto, en una palabra. Lo pinta la pantalla.
     *
     *   no-se-puede   el local no los configuró, o el navegador no sabe
     *   apagado       nunca se han activado en este aparato
     *   bloqueado     se dijo que no. Desde la página ya no se puede
     *                 volver a preguntar: hay que ir a los ajustes.
     *   sin-instalar  un iPhone que la abrió en Safari: ahí Apple solo
     *                 deja avisar a lo que está en la pantalla de inicio
     *   encendido     activado y apuntado
     */
    function estado() {
        if (cfg.clave && navigator.standalone === false) return 'sin-instalar';
        if (!posible()) return 'no-se-puede';
        if (Notification.permission === 'denied')  return 'bloqueado';
        if (Notification.permission === 'granted') return apuntado ? 'encendido' : 'apagado';
        return 'apagado';
    }

    let apuntado = false;

    /* Lo que este aparato recuerda de su apunte: { rol, nombre, cuando }.
       Con eso no lo escribe en la nube cada vez que se enciende la
       pantalla, borra el de antes cuando en el mismo celular entra otra
       persona, y vuelve a apuntarse solo si el navegador lo soltó. */
    const MI_APUNTE = 'menu_aviso_apunte';
    const MEDIO_DIA = 12 * 3600 * 1000;

    function miApunte() {
        try { return JSON.parse(localStorage.getItem(MI_APUNTE)); } catch (e) { return null; }
    }
    function recordarApunte(x) {
        try {
            if (x) localStorage.setItem(MI_APUNTE, JSON.stringify(x));
            else   localStorage.removeItem(MI_APUNTE);
        } catch (e) { /* sin memoria se apunta otra vez, y ya */ }
    }

    /* La clave viaja como texto y el navegador la quiere en bytes. */
    function aBytes(base64url) {
        const relleno = '='.repeat((4 - base64url.length % 4) % 4);
        const normal = (base64url + relleno).replace(/-/g, '+').replace(/_/g, '/');
        const crudo = atob(normal);
        return Uint8Array.from(crudo, c => c.charCodeAt(0));
    }

    const aTexto = buf => btoa(String.fromCharCode(...new Uint8Array(buf)))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

    /**
     * Un nombre corto y estable para este aparato.
     *
     * Sale de la propia dirección del buzón, así que el mismo celular
     * cae siempre en el mismo sitio: reactivar los avisos lo pisa en vez
     * de dejar dos apuntes del mismo aparato. Con dos, la cocina sonaría
     * dos veces por cada pedido.
     */
    async function nombreDe(endpoint) {
        const datos = new TextEncoder().encode(endpoint);
        const resumen = await crypto.subtle.digest('SHA-256', datos);
        return [...new Uint8Array(resumen)].slice(0, 12)
            .map(b => b.toString(16).padStart(2, '0')).join('');
    }

    /** Para saber después qué aparato es sin tener que adivinarlo. */
    function comoEsteAparato() {
        const ua = navigator.userAgent || '';
        const sistema = /Android/i.test(ua) ? 'Android'
                      : /iPhone|iPad|iPod/i.test(ua) ? 'iPhone'
                      : /Windows/i.test(ua) ? 'Windows'
                      : /Mac/i.test(ua) ? 'Mac' : 'otro';
        const instalada = window.matchMedia
            && window.matchMedia('(display-mode: standalone)').matches;
        return sistema + (instalada ? ' (instalada)' : ' (navegador)');
    }

    /* ============================================================
       ACTIVARLOS
       ============================================================ */

    /**
     * Pide permiso y apunta este aparato.
     *
     * Hay que llamarlo DESDE UN TOQUE. El navegador no deja preguntar
     * por las buenas: una página que pregunta sola al abrirse recibe un
     * "no" automático en Chrome, y ese "no" ya no se puede deshacer sin
     * ir a los ajustes del sistema. Por eso solo se llama desde el botón.
     *
     * Devuelve { ok, motivo }.
     */
    async function activar(rol) {
        if (!posible()) {
            return { ok: false, motivo: 'Este local todavía no tiene los avisos montados.' };
        }

        if (Notification.permission === 'denied') {
            return { ok: false, motivo:
                'Este aparato tiene los avisos bloqueados. Hay que permitirlos ' +
                'en los ajustes del navegador — desde aquí ya no se puede preguntar.' };
        }

        if (Notification.permission !== 'granted') {
            const respuesta = await Notification.requestPermission();
            if (respuesta !== 'granted') {
                return { ok: false, motivo: 'Sin permiso no hay avisos. Se puede volver a intentar.' };
            }
        }

        let registro;
        try {
            registro = await navigator.serviceWorker.ready;
        } catch (e) {
            return { ok: false, motivo: 'La aplicación no terminó de instalarse. Recarga y vuelve a probar.' };
        }

        let suscripcion;
        try {
            suscripcion = await suscribir(registro);
        } catch (e) {
            /* Casi siempre es que la clave del local cambió: la de antes
               sigue apuntada en este aparato y no coinciden. Se borra la
               vieja y se vuelve a pedir una con la nueva. */
            try {
                const previa = await registro.pushManager.getSubscription();
                if (previa) await previa.unsubscribe();
                suscripcion = await suscribir(registro);
            } catch (e2) {
                return { ok: false, motivo: 'El navegador no dejó apuntar este aparato: ' + e2.message };
            }
        }

        const guardado = await guardar(suscripcion, rol);
        if (!guardado.ok) return guardado;

        apuntado = true;
        return { ok: true, motivo: '' };
    }

    /* `userVisibleOnly` es obligatorio y significa "cada aviso que reciba
       lo voy a enseñar". No es una formalidad: si el programa recibiera
       avisos sin mostrar nada, sería una forma de seguir a la gente por
       detrás, y por eso los navegadores no lo permiten. Aquí se cumple
       de verdad. */
    const suscribir = registro => registro.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: aBytes(cfg.clave)
    });

    /** Lo apunta en la nube, bajo el papel de quien entró. */
    async function guardar(suscripcion, rol) {
        const cruda = suscripcion.toJSON();
        const nombre = await nombreDe(suscripcion.endpoint);
        const antes = miApunte();
        const mismo = antes && antes.nombre === nombre && antes.rol === (rol || 'otro');
        if (mismo && Date.now() - antes.cuando < MEDIO_DIA) return { ok: true, motivo: '' };

        const apunte = {
            endpoint: suscripcion.endpoint,
            p256dh: (cruda.keys || {}).p256dh || aTexto(suscripcion.getKey('p256dh')),
            auth:   (cruda.keys || {}).auth   || aTexto(suscripcion.getKey('auth')),
            rol: rol || 'otro',
            correo: (typeof Sync !== 'undefined' && Sync.correoSesion && Sync.correoSesion()) || '',
            aparato: comoEsteAparato(),
            creado: Date.now()
        };

        if (typeof Sync === 'undefined' || !Sync.activo) {
            return { ok: false, motivo: 'Este local no tiene la nube conectada.' };
        }

        const r = await Sync.enviar(`avisos/${apunte.rol}/${nombre}`, apunte, 'PUT');
        if (!r.ok) {
            return { ok: false, motivo:
                'No se pudo apuntar este aparato en la nube. ' + (Sync.fallo() || '') };
        }
        recordarApunte({ rol: apunte.rol, nombre, cuando: Date.now() });
        // Era de otra persona, o el navegador le cambió el buzón: el viejo sobra
        if (antes && antes.nombre && !mismo) await Sync.enviar(`avisos/${antes.rol}/${antes.nombre}`, null, 'PUT');
        return { ok: true, motivo: '' };
    }

    /**
     * ¿Sigue apuntado este aparato?
     *
     * Se mira al abrir la pantalla, porque el navegador puede soltar la
     * suscripción por su cuenta —al limpiar datos, al actualizarse— sin
     * decirle nada a nadie. Si se soltó, se vuelve a apuntar sin
     * molestar: el permiso ya está dado y no hay que preguntar otra vez.
     */
    async function revisar(rol) {
        if (!posible() || Notification.permission !== 'granted') { apuntado = false; return false; }

        try {
            const registro = await navigator.serviceWorker.ready;
            let suscripcion = await registro.pushManager.getSubscription();
            const mia = suscripcion && suscripcion.options && suscripcion.options.applicationServerKey;
            if (mia && aTexto(mia) !== cfg.clave) {         // es de la clave de antes: ya no le llega nada
                await suscripcion.unsubscribe();
                suscripcion = null;
            }
            if (!suscripcion && miApunte()) suscripcion = await suscribir(registro);
            if (!suscripcion) { apuntado = false; return false; }

            await guardar(suscripcion, rol);
            apuntado = true;
            return true;
        } catch (e) {
            apuntado = false;
            return false;
        }
    }

    /**
     * Se cerró la sesión: este aparato deja de recibir los avisos de esa
     * cuenta. El apunte se recuerda, y al volver a entrar se vuelve a
     * apuntar solo, con el papel de quien entre.
     */
    async function soltar() {
        if (!apuntado && !miApunte()) return;
        apuntado = false;
        try {
            const registro = await navigator.serviceWorker.ready;
            const suscripcion = await registro.pushManager.getSubscription();
            if (suscripcion) await suscripcion.unsubscribe();
        } catch (e) { /* sin avisos montados no hay nada que soltar */ }
    }

    /** Los avisos que quedaron en la pantalla sobran: ya se está mirando. */
    async function recoger() {
        try {
            const registro = await navigator.serviceWorker.ready;
            (await registro.getNotifications()).forEach(n => n.close());
        } catch (e) { /* no todos los navegadores saben */ }
    }

    /** Dejar de recibirlos en este aparato. */
    async function apagar() {
        try {
            const registro = await navigator.serviceWorker.ready;
            const suscripcion = await registro.pushManager.getSubscription();
            if (!suscripcion) { apuntado = false; return true; }

            const antes = miApunte();
            await suscripcion.unsubscribe();
            recordarApunte(null);
            if (antes && typeof Sync !== 'undefined' && Sync.activo) {
                await Sync.enviar(`avisos/${antes.rol}/${antes.nombre}`, null, 'PUT');
            }
            apuntado = false;
            return true;
        } catch (e) {
            return false;
        }
    }

    /** Que llegue uno de verdad a ESTE aparato, a los diez segundos. */
    async function probar() {
        const mio = miApunte();
        return !!(mio && typeof Sync !== 'undefined' && Sync.avisar &&
                  await Sync.avisar({ que: 'prueba', rol: mio.rol, aparato: mio.nombre }, 2));
    }

    return { posible, estado, activar, revisar, apagar, soltar, recoger, probar, nombreDe };

})();


/* ============================================================
   EL BOTÓN, EN LAS CUATRO PANTALLAS

   Va aquí y no en estacion.js ni en comanda.js porque es exactamente
   el mismo en todas. Se engancha solo: la pantalla no tiene que
   saber que esto existe.
   ============================================================ */

(() => {

    const boton = () => document.getElementById('btn-avisos');

    /* El gerente entra a cualquiera: recibe lo de la pantalla que abrió. */
    const DE_ESTA_PANTALLA = { cocina: 'cocina', parrilla: 'parrilla', comanda: 'mesero', servir: 'servir' };

    /** El papel de quien entró. Sin sesión no hay nada que ofrecer. */
    function papel() {
        const rol = (typeof Sync !== 'undefined' && Sync.rolSesion) ? Sync.rolSesion() : null;
        if (rol !== 'gerente') return rol;
        const [cual] = /(cocina|parrilla|comanda|servir)(?=(\.html)?$)/.exec(location.pathname) || [];
        return DE_ESTA_PANTALLA[cual] || null;
    }

    const TEXTOS = {
        apagado: {
            clase: 'ofrece',
            html: '<i class="fas fa-bell"></i> Avisarme aunque esté guardado' +
                  '<span>Suena aunque la pantalla esté apagada o el celular en el bolsillo</span>'
        },
        encendido: {
            clase: 'puesto',
            html: '<i class="fas fa-bell"></i> Este aparato ya recibe avisos' +
                  '<span>Toca si quieres dejar de recibirlos aquí</span>'
        },
        bloqueado: {
            clase: 'trabado',
            html: '<i class="fas fa-ban"></i> Los avisos están bloqueados en este aparato' +
                  '<span>Hay que permitirlos en los ajustes del navegador — desde aquí ya no se puede pedir</span>'
        },
        'sin-instalar': {
            clase: 'trabado',
            html: '<i class="fas fa-bell"></i> Para que este iPhone avise estando guardado' +
                  '<span>Toca Compartir → Agregar a inicio, y ábrela desde ese icono</span>'
        }
    };

    let ocupado = false;

    function pintar() {
        const b = boton();
        if (!b) return;

        const cual = Aviso.estado();

        /* Sin sesión no se ofrece: preguntar antes de saber quién entró
           dejaría el aparato apuntado con el papel equivocado, y después
           sonaría la cocina por un pedido de parrilla. */
        if (cual === 'no-se-puede' || !papel()) { b.hidden = true; return; }

        const t = TEXTOS[cual] || TEXTOS.apagado;
        b.hidden = false;
        b.className = 'srv-avisos ' + t.clase;
        b.innerHTML = t.html;
        b.disabled = ocupado || cual === 'bloqueado' || cual === 'sin-instalar';
    }

    async function tocar() {
        if (ocupado) return;
        const rol = papel();
        if (!rol) return;

        ocupado = true;
        pintar();

        try {
            if (Aviso.estado() === 'encendido') {
                if (confirm('¿Dejar de recibir avisos en este aparato?')) {
                    await Aviso.apagar();
                    if (typeof toast === 'function') toast('Este aparato ya no recibe avisos');
                }
            } else {
                const r = await Aviso.activar(rol);
                /* Y se prueba ahí mismo, con la pantalla apagada: es la
                   única forma de saber que este celular sí suena. Que
                   nadie se entere en pleno servicio de que no. */
                const prueba = r.ok && await Aviso.probar();
                const texto = !r.ok ? r.motivo
                    : prueba ? 'Listo. APAGA LA PANTALLA: en 10 segundos te llega uno de prueba'
                    : 'Listo: este aparato ya recibe avisos';
                if (typeof toast === 'function') toast(texto);
                else if (!r.ok) alert(texto);
            }
        } finally {
            ocupado = false;
            pintar();
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const b = boton();
        if (!b) return;
        b.addEventListener('click', tocar);

        /* Se revisa al abrir y al volver a la pantalla. El navegador
           puede soltar la suscripción por su cuenta —al limpiar datos, al
           actualizarse— sin decírselo a nadie; si se soltó, se vuelve a
           apuntar sin molestar, porque el permiso ya está dado. */
        let deQuien;
        const revisar = () => {
            const rol = deQuien = papel();
            (rol ? Aviso.revisar(rol) : Aviso.soltar()).then(pintar);
            if (!document.hidden) Aviso.recoger();
        };

        revisar();
        document.addEventListener('visibilitychange', () => { if (!document.hidden) revisar(); });

        /* Y de tanto en tanto, porque entrar o salir con correo y clave no
           avisa a nadie: hasta que no hay sesión no se sabe qué papel
           tiene este aparato, y el botón no puede salir antes. */
        setInterval(() => { if (papel() !== deQuien) revisar(); else pintar(); }, 4000);
    });

})();
