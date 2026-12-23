/* ============================================================
   PONER-LIMITES.JS  —  Hasta cuándo se cambia un pedido, en las reglas

       node scripts/poner-limites.js

   Los dos límites —los minutos del cambio total y cuántas tandas van
   protegidas al principio de la cola— se escriben UNA vez, en
   js/menu-data.js. Las pantallas los leen de ahí. Las reglas de Firebase
   no pueden leer un archivo: llevan los números dentro, y esto los pone.
   Después hay que publicarlas (FIREBASE.md).

   Las reglas no admiten comentarios, así que la explicación de lo que
   hace cada una está aquí, al lado de donde se arma.

   QUÉ EXIGE LA NUBE PARA TOCAR LOS PLATOS DE UNA TANDA YA MANDADA

   · Que siga en pie: ni entregada, ni anulada, ni sacada de la parrilla.
   · Que quede apuntado. Todo cambio trae en el MISMO envío su registro
     en `ediciones`, con la hora del servidor, quién fue y qué cambió. Sin
     registro no entra: así la etiqueta "Editado" no se puede esquivar.
   · Para cambiarlo TODO, además, una de dos: que no hayan pasado los
     minutos desde que llegó, o que tenga por delante las tandas
     protegidas.

   CÓMO SE COMPRUEBA LA POSICIÓN EN LA COLA. Las reglas no saben contar:
   no hay forma de recorrer una lista. Pero sí de comprobar lo que se les
   dice. El celular manda en `delante` cuáles son las cuatro tandas que
   tiene por delante, y la nube revisa, con lo que hay EN ESE MOMENTO, que
   las cuatro existan, sean de la parrilla, sigan sin salir y hayan
   llegado antes, cada una después de la anterior y todas antes que esta.
   Si justo se entregó una, la prueba ya no vale y el cambio se rechaza:
   no importa lo que se viera en la pantalla.

   LO QUE NO SE COCINA —bebidas, porciones, la tarrina y lo de la tienda—
   se cambia hasta que se paga. La nube lo reconoce por la primera letra
   de su identificador: b, r, t y x. Por eso cada plato ocupa una fila
   propia y su proteína no se puede cambiar suelta: `platoId` no tiene
   permiso por su cuenta en ningún lado.
   ============================================================ */

'use strict';

const fs   = require('fs');
const path = require('path');
const vm   = require('vm');

const RAIZ   = path.join(__dirname, '..');
const DATOS  = path.join(RAIZ, 'js', 'menu-data.js');
const REGLAS = path.join(RAIZ, 'firebase-rules.json');

/** Los límites y las cuentas, sacados de js/menu-data.js. */
function leerDatos() {
    const fuera = {};
    vm.runInNewContext(fs.readFileSync(DATOS, 'utf8') +
        '\n;sacar(RESTAURANTE, EQUIPO);', { sacar: (r, e) => { fuera.r = r; fuera.e = e; } });
    return {
        minutos: fuera.r.minutosCambioTotal,
        protegidas: fuera.r.colaProtegida,
        equipo: fuera.e
    };
}

/** Lo que no se cocina, por la primera letra de su identificador. */
const LIBRE = '/^[brtx]/';

/**
 * Las reglas que dependen de los límites: { ruta de la regla: expresión }.
 */
function expresiones({ minutos, protegidas, equipo }) {
    if (!(minutos > 0)) throw new Error('minutosCambioTotal tiene que ser un número mayor que 0');
    if (!(Number.isInteger(protegidas) && protegidas >= 1 && protegidas <= 9)) {
        throw new Error('colaProtegida tiene que ser un número entero de 1 a 9');
    }

    const uid = rol => Object.keys(equipo).find(u => equipo[u] === rol);

    // Quien toma pedidos: el gerente, el mesero y el asador
    const TOMA = 'auth != null && (' + ['gerente', 'mesero', 'parrilla']
        .map(r => `auth.uid == '${uid(r)}'`).join(' || ') + ')';
    const VENTANA = Math.round(minutos * 60000);

    // `com` es la comanda vista desde esa regla, tal como estaba
    const enPie = com => `${com}.child('estado').val() == 'nuevo' && ${com}.child('sacado').val() != true`;

    // `com`, la comanda tal como quedaría: su último registro es de este mismo envío
    const registro  = com => `${com}.child('ediciones/' + ${com}.child('edicion').val()`;
    const apuntado  = com => `${registro(com)} + '/cuando').val() == now`;
    const conPrueba = com => `${registro(com)} + '/delante').exists()`;

    const todo = (antes, queda) => `${TOMA} && ${enPie(antes)} && ${apuntado(queda)}` +
        ` && (now - ${antes}.child('enviado').val() <= ${VENTANA} || ${conPrueba(queda)})`;

    const acompanantes = (antes, queda) => `${TOMA} && ${enPie(antes)} && ${apuntado(queda)}`;

    /* La prueba de la cola, revisada una sola vez: al apuntar la edición.
       Va en su .validate, que Firebase mira también cuando se escribe más
       adentro, y el registro solo se puede crear, nunca retocar. */
    const puestos = 'abcdefghi'.slice(0, protegidas).split('');
    const tanda   = p => `root.child('servicio/comandas/' + newData.child('delante/${p}').val())`;
    const esta    = `root.child('servicio/comandas/' + $comanda)`;
    const espera  = c => `${enPie(c)} && ${c}.child('parrilla').val() == true`;
    const llegoAntes = (a, b) => `(${a}.child('enviado').val() < ${b}.child('enviado').val() || ` +
        `(${a}.child('enviado').val() == ${b}.child('enviado').val() && ${a}.child('id').val() < ${b}.child('id').val()))`;
    const cola = [`${esta}.child('parrilla').val() == true`]
        .concat(puestos.map(p => espera(tanda(p))))
        .concat(puestos.map((p, i) => llegoAntes(tanda(p), i + 1 < puestos.length ? tanda(puestos[i + 1]) : esta)))
        .join(' && ');

    const arriba = n => 'data' + '.parent()'.repeat(n);
    const queda  = n => 'newData' + '.parent()'.repeat(n);
    const C = 'servicio/comandas/$comanda/';

    const reglas = {
        // La lista entera de platos, y si algo de ella va a la parrilla
        [C + 'items/.write']:    `${todo(arriba(1), queda(1))} && newData.exists()`,
        [C + 'parrilla/.write']: todo(arriba(1), queda(1)),

        // Una fila suelta: solo lo que no se cocina, y hasta que se paga
        [C + 'items/$fila/.write']: `${TOMA} && ${arriba(2)}.child('estado').val() != 'anulado'` +
            ` && (!data.exists() || data.child('platoId').val().matches(${LIBRE}))` +
            ` && (!newData.exists() || newData.child('platoId').val().matches(${LIBRE}))`,

        /* Decir "esta fila es la del plato tal" sin cambiarla. Va en los
           envíos de acompañantes: si mientras tanto otro celular movió las
           filas, el envío entero se cae en vez de quitarle el arroz al
           plato de al lado. */
        [C + 'items/$fila/uid/.write']: `${TOMA} && newData.val() == data.val()`,

        // Pasar la cuenta entera a "para llevar", o al revés
        [C + 'items/$fila/llevar/.write']: `${TOMA} && ${arriba(3)}.child('estado').val() == 'nuevo'` +
            ` && data.parent().child('platoId').exists()`,

        // La cuenta de la menestra de la mesa es un acompañante más
        [C + 'menestra/.write']: acompanantes(arriba(1), queda(1)),

        [C + 'ediciones/$edicion/.write']: `${TOMA} && !data.exists() && newData.exists()`,
        [C + 'ediciones/$edicion/.validate']: "newData.hasChildren(['cuando', 'quien', 'cambios'])" +
            " && newData.child('cuando').val() == now && newData.child('quien').val() == auth.uid" +
            ` && (!newData.child('delante').exists() || (${cola}))`
    };

    // Los acompañantes de un plato, uno por uno
    ['sin', 'cambio', 'menestra'].forEach(campo => {
        reglas[C + 'items/$fila/' + campo + '/.write'] =
            `${acompanantes(arriba(3), queda(3))} && data.parent().child('platoId').exists()`;
    });
    return reglas;
}

/** La regla que hay en esa ruta, o undefined. */
const reglaEn = (reglas, ruta) =>
    ruta.split('/').reduce((nodo, paso) => (nodo && typeof nodo === 'object' ? nodo[paso] : undefined), reglas);

/** Las que no dicen lo que dicen las constantes: [ruta, la que hay, la que toca]. */
function desajustes(reglas, datos) {
    const tocan = expresiones(datos || leerDatos());
    return Object.keys(tocan)
        .map(ruta => [ruta, reglaEn(reglas, ruta), tocan[ruta]])
        .filter(([, hay, toca]) => hay !== toca);
}

/**
 * Cambia esas reglas dentro del TEXTO, línea por línea, sin volver a
 * escribir el archivo: así se conserva tal como está ordenado a mano.
 */
function ponerEnTexto(texto, datos) {
    let fuera = texto;
    desajustes(JSON.parse(texto).rules, datos).forEach(([ruta, hay, toca]) => {
        if (typeof hay !== 'string') throw new Error('Falta la regla ' + ruta + ' en firebase-rules.json');
        fuera = fuera.split(JSON.stringify(hay)).join(JSON.stringify(toca));
    });
    const quedan = desajustes(JSON.parse(fuera).rules, datos);
    if (quedan.length) throw new Error('No se pudo poner ' + quedan.map(q => q[0]).join(', '));
    return fuera;
}

module.exports = { leerDatos, expresiones, desajustes, ponerEnTexto, LIBRE };

if (require.main === module) {
    const datos  = leerDatos();
    const texto  = fs.readFileSync(REGLAS, 'utf8');
    const nuevo  = ponerEnTexto(texto, datos);
    const cuando = `${datos.minutos} minutos y ${datos.protegidas} tandas protegidas`;

    if (nuevo === texto) {
        console.log(`Las reglas ya dicen ${cuando}. No hay nada que cambiar.`);
    } else {
        fs.writeFileSync(REGLAS, nuevo);
        console.log(`Listo: firebase-rules.json dice ahora ${cuando}.\n` +
            'Falta publicarlo en la consola de Firebase, con el local cerrado (ver FIREBASE.md).');
    }
}
