/* ============================================================
   SOBRE.MJS  —  Meter un aviso en su sobre y firmarlo

   Lo mismo que scripts/avisar.js y con la misma prueba: el ejemplo del
   estándar (RFC 8291), byte por byte. Está escrito otra vez porque aquí
   no existe el `crypto` de Node: Cloudflare trae el de los navegadores.
   ============================================================ */

const enBytes = t => new TextEncoder().encode(t);
const aTexto = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const deTexto = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

function pegar(...trozos) {
    const todo = new Uint8Array(trozos.reduce((n, t) => n + t.length, 0));
    let i = 0;
    trozos.forEach(t => { todo.set(t, i); i += t.length; });
    return todo;
}

/** La clave privada son 32 bytes; las coordenadas públicas van aparte, en los 65 de la pública. */
const comoJwk = (privada, publica) => {
    const p = deTexto(publica);
    return { kty: 'EC', crv: 'P-256', ext: true, d: privada, x: aTexto(p.subarray(1, 33)), y: aTexto(p.subarray(33, 65)) };
};

async function derivar(sal, material, info, largo) {
    const llave = await crypto.subtle.importKey('raw', material, 'HKDF', false, ['deriveBits']);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: sal, info }, llave, largo * 8));
}

/**
 * Cifra el aviso para UN celular: ni Google ni nadie por el camino puede
 * leerlo. `fijas` es solo para la prueba del estándar.
 */
async function cifrar(destino, mensaje, fijas) {
    const CURVA = { name: 'ECDH', namedCurve: 'P-256' };
    const suClave = deTexto(destino.p256dh);

    // Una clave de un solo uso: repetirla dejaría deshacer el cifrado
    let privada, miClave;
    if (fijas) {
        privada = await crypto.subtle.importKey('jwk', comoJwk(fijas.privada, fijas.publica), CURVA, false, ['deriveBits']);
        miClave = deTexto(fijas.publica);
    } else {
        const par = await crypto.subtle.generateKey(CURVA, true, ['deriveBits']);
        privada = par.privateKey;
        miClave = new Uint8Array(await crypto.subtle.exportKey('raw', par.publicKey));
    }
    const sal = fijas ? deTexto(fijas.sal) : crypto.getRandomValues(new Uint8Array(16));

    const suya = await crypto.subtle.importKey('raw', suClave, CURVA, false, []);
    const compartido = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: suya }, privada, 256));
    const material = await derivar(deTexto(destino.auth), compartido, pegar(enBytes('WebPush: info\0'), suClave, miClave), 32);
    const llave = await derivar(sal, material, enBytes('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await derivar(sal, material, enBytes('Content-Encoding: nonce\0'), 12);

    const aes = await crypto.subtle.importKey('raw', llave, 'AES-GCM', false, ['encrypt']);
    const cuerpo = new Uint8Array(await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: nonce }, aes, pegar(enBytes(mensaje), new Uint8Array([2]))));

    // sal | tamaño de trozo (4096) | cuánto mide mi clave | mi clave | lo cifrado
    return pegar(sal, new Uint8Array([0, 0, 16, 0, miClave.length]), miClave, cuerpo);
}

/* La firma vale doce horas y es la misma para todos los celulares de la
   misma marca de buzón. Se guarda para no rehacerla en cada aviso. */
const firmas = new Map();

async function firma(env, endpoint) {
    const aud = new URL(endpoint).origin;
    const hay = firmas.get(aud);
    if (hay && Date.now() < hay.hasta) return hay.texto;

    const llave = await crypto.subtle.importKey('jwk', comoJwk(env.PUSH_PRIVADA, env.PUSH_PUBLICA),
        { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sinFirma = aTexto(enBytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))) + '.' +
        aTexto(enBytes(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.SITIO })));
    const firmado = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, llave, enBytes(sinFirma));
    const texto = `vapid t=${sinFirma}.${aTexto(firmado)}, k=${env.PUSH_PUBLICA}`;
    firmas.set(aud, { texto, hasta: Date.now() + 11 * 3600 * 1000 });
    return texto;
}

export { cifrar, firma };
