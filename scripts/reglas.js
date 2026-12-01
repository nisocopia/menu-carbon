/* ============================================================
   REGLAS.JS  —  Las reglas de Firebase, ejecutadas aquí mismo

   Las pruebas imitaban las reglas a mano: una función que "hacía lo
   mismo" que firebase-rules.json. Imitarlas es probar la imitación. Si
   la regla de verdad tenía una letra mal, la prueba pasaba igual y el
   error salía la noche del servicio, con un cliente que no podía pedir
   o con una puerta abierta que nadie veía.

   Esto lee las reglas DEL ARCHIVO y las evalúa como Firebase:

     · .write baja desde la raíz y el primero que dice que sí, abre;
       uno más hondo no puede cerrar lo que abrió uno de arriba;
     · .validate mira el dato que QUEDARÍA, en el sitio escrito, en todo
       lo de debajo y en los de arriba, y nunca en lo que se borra;
     · un "$otro": { ".validate": false } rechaza la hija que no está en
       la lista;
     · varias ramas de una vez entran todas o ninguna;
     · { ".sv": "timestamp" } es la hora del servidor (`now`);
     · un error dentro de la expresión —comparar un número con algo que
       no existe, pegarle a un texto lo que no es texto— cuenta como "no",
       igual que allá.

   No es el servidor de Google: no reproduce cada rareza de su lenguaje.
   Por eso las reglas se escriben con lo más simple que entiende
   Firebase, y lo que se compruebe aquí se vuelve a mirar al publicarlas.

   Se usa así:

       const motor = require('./reglas.js').crear(JSON.parse(texto).rules);
       motor.escribir(base, { ruta, valor, metodo, auth, ahora })
         -> { ok, motivo, base: la que quedaría }
       motor.leer(base, { ruta, auth, ahora }) -> { ok }

   `auth` es null para quien no entró (el comensal) o { uid, token: { email } }.
   ============================================================ */

'use strict';

const vm = require('vm');

/* Las expresiones se corren en un mundo aparte, con los métodos de texto
   que tiene Firebase (matches, beginsWith…). Así no se ensucia el
   String de Node y una regla no puede tocar nada de fuera. */
const mundo = vm.createContext({});
vm.runInContext(`
    String.prototype.matches    = function (re) { return re.test(String(this)); };
    String.prototype.beginsWith = function (s)  { return String(this).indexOf(s) === 0; };
    String.prototype.endsWith   = function (s)  { const t = String(this); return t.slice(t.length - s.length) === s; };
    String.prototype.contains   = function (s)  { return String(this).indexOf(s) >= 0; };
`, mundo);

/* Lo que devuelve .val() cuando ahí no hay nada. No es null a propósito:
   en JavaScript null < 5 da true, y en Firebase comparar con lo que no
   existe es un error, o sea un "no". Esto se queja si alguien intenta
   compararlo o pegarlo a un texto, y la regla entera cae. */
const NADA = vm.runInContext(`Object.freeze({
    valueOf()  { throw new Error('se comparó algo que no existe'); },
    toString() { throw new Error('se usó como texto algo que no existe'); }
})`, mundo);

const partir = ruta => String(ruta || '').split('/').filter(Boolean);

const copiar = v => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

function leerEn(base, partes) {
    let nodo = base;
    for (const p of partes) {
        if (!nodo || typeof nodo !== 'object' || !(p in nodo)) return undefined;
        nodo = nodo[p];
    }
    return nodo;
}

/** Como en Firebase: lo vacío no existe. Un objeto sin hijas desaparece. */
function podar(v) {
    if (v === null || v === undefined) return undefined;
    if (Array.isArray(v)) v = Object.assign({}, v);
    if (typeof v !== 'object') return v;
    const fuera = {};
    Object.keys(v).forEach(k => {
        const h = podar(v[k]);
        if (h !== undefined) fuera[k] = h;
    });
    return Object.keys(fuera).length ? fuera : undefined;
}

function ponerEn(base, partes, valor) {
    if (!partes.length) return podar(valor) || {};
    const raiz = base && typeof base === 'object' ? base : {};
    let nodo = raiz;
    for (let i = 0; i < partes.length - 1; i++) {
        if (!nodo[partes[i]] || typeof nodo[partes[i]] !== 'object') nodo[partes[i]] = {};
        nodo = nodo[partes[i]];
    }
    const v = podar(valor);
    if (v === undefined) delete nodo[partes[partes.length - 1]];
    else nodo[partes[partes.length - 1]] = v;
    return podar(raiz) || {};
}

/** La hora del servidor, donde venga pedida. */
function conHora(v, ahora) {
    if (v && typeof v === 'object') {
        if (v['.sv'] === 'timestamp') return ahora;
        const c = Array.isArray(v) ? v.slice() : Object.assign({}, v);
        Object.keys(c).forEach(k => { c[k] = conHora(c[k], ahora); });
        return c;
    }
    return v;
}

/* ---------- Lo que la regla ve: data, newData, root ---------- */

function foto(base, partes) {
    const valor = () => leerEn(base, partes);
    const f = {
        val: () => { const v = valor(); return v === undefined ? NADA : copiar(v); },
        exists: () => valor() !== undefined,
        child: ruta => foto(base, partes.concat(partir(String(ruta)))),
        parent: () => foto(base, partes.slice(0, -1)),
        hasChild: ruta => leerEn(base, partes.concat(partir(String(ruta)))) !== undefined,
        hasChildren: lista => {
            const v = valor();
            if (!v || typeof v !== 'object') return false;
            if (!lista) return Object.keys(v).length > 0;
            return Array.from(lista).every(k => v[k] !== undefined);
        },
        isString:  () => typeof valor() === 'string',
        isNumber:  () => typeof valor() === 'number',
        isBoolean: () => typeof valor() === 'boolean',
        getPriority: () => null
    };
    return f;
}

/* ---------- Pasar la expresión de Firebase a JavaScript ----------

   Son casi el mismo idioma. Lo único que cambia de sentido es la
   igualdad: en Firebase == no convierte tipos ('1' == 1 es falso), que
   en JavaScript se escribe ===. Se cambia fuera de los textos y de las
   expresiones regulares, que se copian tal cual. */

function aJs(expr) {
    let s = '';
    for (let i = 0; i < expr.length; i++) {
        const c = expr[i];
        if (c === "'" || c === '"') {
            let j = i + 1;
            while (j < expr.length && expr[j] !== c) j += expr[j] === '\\' ? 2 : 1;
            s += expr.slice(i, j + 1);
            i = j;
            continue;
        }
        // Una expresión regular solo aparece como argumento de matches(
        if (c === '/' && /matches\(\s*$/.test(s)) {
            let j = i + 1, enClase = false;
            while (j < expr.length) {
                if (expr[j] === '\\') { j += 2; continue; }
                if (expr[j] === '[') enClase = true;
                else if (expr[j] === ']') enClase = false;
                else if (expr[j] === '/' && !enClase) break;
                j++;
            }
            j++;
            while (j < expr.length && /[a-z]/i.test(expr[j])) j++;
            s += expr.slice(i, j);
            i = j - 1;
            continue;
        }
        if ((c === '=' || c === '!') && expr[i + 1] === '=' && expr[i + 2] !== '=') {
            s += c === '=' ? '===' : '!==';
            i++;
            continue;
        }
        s += c;
    }
    return s;
}

const compiladas = new Map();

function evaluar(expr, ctx) {
    if (expr === true || expr === 'true') return true;
    if (expr === false || expr === 'false' || expr === undefined || expr === null) return false;
    const nombres = Object.keys(ctx);
    const clave = nombres.join(',') + '|' + expr;
    let f = compiladas.get(clave);
    if (!f) {
        f = vm.runInContext(`(function (${nombres.join(', ')}) { return (${aJs(String(expr))}); })`, mundo);
        compiladas.set(clave, f);
    }
    try {
        return f(...nombres.map(n => ctx[n])) === true;
    } catch (e) {
        return false;                    // como en Firebase: un error es un "no"
    }
}

/* ---------- Encontrar la regla de cada sitio ---------- */

/** La regla de la hija `seg` dentro de `nodo`, y la variable que la nombra. */
function hijaDe(nodo, seg) {
    if (!nodo || typeof nodo !== 'object') return null;
    if (Object.prototype.hasOwnProperty.call(nodo, seg) && seg[0] !== '.' && seg[0] !== '$') {
        return { nodo: nodo[seg], variable: null };
    }
    const comodin = Object.keys(nodo).find(k => k[0] === '$');
    return comodin ? { nodo: nodo[comodin], variable: comodin } : null;
}

/** Las reglas desde la raíz hasta esa ruta, con sus variables. */
function camino(reglas, partes) {
    const pasos = [{ nodo: reglas, vars: {}, partes: [] }];
    let nodo = reglas, vars = {};
    for (let i = 0; i < partes.length; i++) {
        const h = hijaDe(nodo, partes[i]);
        if (!h) break;
        vars = Object.assign({}, vars);
        if (h.variable) vars[h.variable] = partes[i];
        nodo = h.nodo;
        pasos.push({ nodo, vars, partes: partes.slice(0, i + 1) });
    }
    return pasos;
}

function crear(reglas) {

    const ctxDe = (paso, antes, despues, auth, ahora) => Object.assign({
        auth: auth || null,
        now: ahora,
        root: foto(antes, []),
        data: foto(antes, paso.partes),
        newData: foto(despues, paso.partes)
    }, paso.vars);

    /** ¿Alguien de la raíz a este sitio deja escribir? */
    function puedeEscribir(partes, antes, despues, auth, ahora) {
        return camino(reglas, partes).some(paso =>
            paso.nodo && paso.nodo['.write'] !== undefined &&
            evaluar(paso.nodo['.write'], ctxDe(paso, antes, despues, auth, ahora)));
    }

    /**
     * Las validaciones del dato que quedaría: en el sitio escrito y todo lo
     * de debajo, y en los de arriba. Devuelve la ruta que falla, o null.
     */
    function validar(partes, antes, despues, auth, ahora) {
        const pasos = camino(reglas, partes);

        /* Si las reglas no llegan hasta el sitio escrito, todas las que
           hay son de sitios de arriba, y lo de debajo no tiene reglas
           que cumplir. */
        const llega = pasos.length - 1 === partes.length;

        // Hacia arriba: la raíz y cada ancestro, si en el dato nuevo existen
        for (const paso of (llega ? pasos.slice(0, -1) : pasos)) {
            if (leerEn(despues, paso.partes) === undefined) continue;
            const v = paso.nodo && paso.nodo['.validate'];
            if (v !== undefined && !evaluar(v, ctxDe(paso, antes, despues, auth, ahora))) {
                return '/' + paso.partes.join('/');
            }
        }

        // El sitio escrito y lo que lleva dentro
        if (!llega) return null;
        const bajar = paso => {
            const valor = leerEn(despues, paso.partes);
            if (valor === undefined) return null;
            const v = paso.nodo && paso.nodo['.validate'];
            if (v !== undefined && !evaluar(v, ctxDe(paso, antes, despues, auth, ahora))) {
                return '/' + paso.partes.join('/');
            }
            if (valor && typeof valor === 'object') {
                for (const k of Object.keys(valor)) {
                    const h = hijaDe(paso.nodo, k);
                    if (!h) continue;
                    const vars = Object.assign({}, paso.vars);
                    if (h.variable) vars[h.variable] = k;
                    const fallo = bajar({ nodo: h.nodo, vars, partes: paso.partes.concat(k) });
                    if (fallo) return fallo;
                }
            }
            return null;
        };
        return bajar(pasos[pasos.length - 1]);
    }

    /**
     * Una escritura: PUT reemplaza el sitio; PATCH cambia cada hija que
     * trae —y cada una se revisa por su lado—, y en la raíz es lo de
     * "varias ramas de una vez".
     */
    function escribir(base, { ruta, valor, metodo, auth, ahora }) {
        const t = typeof ahora === 'number' ? ahora : Date.now();
        const antes = podar(copiar(base) || {}) || {};
        const partes = partir(ruta);
        const v = conHora(copiar(valor), t);

        const sitios = [];
        if ((metodo || 'PUT') === 'PATCH') {
            if (!v || typeof v !== 'object') return { ok: false, motivo: 'un retoque necesita un objeto', base: antes };
            Object.keys(v).forEach(k => sitios.push({ partes: partes.concat(partir(k)), valor: v[k] }));
        } else {
            sitios.push({ partes, valor: v });
        }

        let despues = copiar(antes);
        sitios.forEach(s => { despues = ponerEn(despues, s.partes, s.valor); });

        for (const s of sitios) {
            if (!puedeEscribir(s.partes, antes, despues, auth, t)) {
                return { ok: false, motivo: 'sin permiso en /' + s.partes.join('/'), base: antes };
            }
        }
        for (const s of sitios) {
            const fallo = validar(s.partes, antes, despues, auth, t);
            if (fallo) return { ok: false, motivo: 'no pasa la validación de ' + fallo, base: antes };
        }
        return { ok: true, motivo: '', base: despues };
    }

    /** Una lectura: basta un .read que diga que sí, de la raíz a ese sitio. */
    function leer(base, { ruta, auth, ahora }) {
        const t = typeof ahora === 'number' ? ahora : Date.now();
        const datos = podar(copiar(base) || {}) || {};
        const ok = camino(reglas, partir(ruta)).some(paso =>
            paso.nodo && paso.nodo['.read'] !== undefined &&
            evaluar(paso.nodo['.read'], ctxDe(paso, datos, datos, auth, t)));
        return { ok };
    }

    return { escribir, leer };
}

/**
 * Lo que devuelve Firebase al leer: una lista guardada como { 0: …, 1: … }
 * vuelve como lista si sus llaves son números y están casi todas. Así
 * contesta la nube de verdad, y el código tiene que entender las dos.
 */
function comoLaDevuelve(v) {
    if (!v || typeof v !== 'object') return v;
    const claves = Object.keys(v);
    const fuera = {};
    claves.forEach(k => { fuera[k] = comoLaDevuelve(v[k]); });
    if (claves.length && claves.every(k => /^(0|[1-9][0-9]*)$/.test(k))) {
        const max = Math.max(...claves.map(Number));
        if (claves.length > (max + 1) / 2) {
            return Array.from({ length: max + 1 }, (_, i) => (i in fuera ? fuera[i] : null));
        }
    }
    return fuera;
}

module.exports = { crear, aJs, podar, conHora, comoLaDevuelve };
