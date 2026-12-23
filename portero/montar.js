/**
 * MONTAR.JS  —  Poner el portero en Cloudflare y conectarlo con la página
 *
 *     node portero/montar.js            1. lo sube y guarda sus claves
 *     node portero/montar.js --poner    2. lo conecta con la página
 *
 * Antes, una sola vez, hay que darle permiso a este computador:
 *
 *     npx wrangler login
 *
 * NINGUNA CLAVE SALE EN PANTALLA NI QUEDA EN EL PROYECTO. El repositorio
 * es público. Se inventan aquí, van derecho a Cloudflare, y lo único que
 * hay que copiar a mano —el correo y la contraseña de la cuenta que el
 * portero usa para entrar a Firebase— se abre en el Bloc de notas, en un
 * archivo fuera del proyecto que el segundo paso borra.
 *
 * Correrlo otra vez no rompe nada: cambia la contraseña del portero (y
 * hay que ponérsela otra vez en Firebase) y deja la clave de los avisos
 * como estaba. Con --avisos-nuevos cambia también esa; cada celular se
 * vuelve a apuntar solo la próxima vez que se abra.
 */

'use strict';

const { spawnSync, spawn } = require('child_process');
const { generateKeyPairSync, randomBytes } = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const RAIZ  = path.join(__dirname, '..');
const NOTA  = path.join(os.tmpdir(), 'cuenta-del-portero.txt');
const FICHA = path.join(__dirname, 'wrangler.json');
const PAGINAS = ['index', 'comanda', 'cocina', 'parrilla', 'servir', 'panel'];

const leer = ruta => fs.readFileSync(path.join(RAIZ, ruta), 'utf8');
const poner = (ruta, texto) => fs.writeFileSync(path.join(RAIZ, ruta), texto);

function salir(motivo) { console.error('\n' + motivo + '\n'); process.exit(1); }

/** Corre wrangler. Las claves van por la entrada, nunca en la orden: lo que va en la orden lo ve cualquiera. */
function wrangler(orden, entrada) {
    const r = spawnSync('npx --yes wrangler@4 ' + orden, {
        cwd: __dirname, shell: true, encoding: 'utf8', input: entrada,
        env: Object.assign({}, process.env, { WRANGLER_SEND_METRICS: 'false' })
    });
    return { ok: r.status === 0, texto: (r.stdout || '') + (r.stderr || '') };
}

const valorDe = (objeto, campo) =>
    (new RegExp(`const ${objeto}\\s*=\\s*\\{[\\s\\S]*?\\b${campo}:\\s*'([^']*)'`).exec(leer('js/menu-data.js')) || [])[1] || '';

function ponerValor(objeto, campo, valor) {
    const antes = leer('js/menu-data.js');
    const luego = antes.replace(new RegExp(`(const ${objeto}\\s*=\\s*\\{[\\s\\S]*?\\b${campo}:\\s*)'[^']*'`), `$1'${valor}'`);
    if (!luego.includes(`${campo}: '${valor}'`)) salir(`No encuentro dónde poner ${objeto}.${campo} en js/menu-data.js.`);
    poner('js/menu-data.js', luego);
}

/* ============================================================
   1. SUBIRLO
   ============================================================ */

function subir() {
    if (!/you are logged in/i.test(wrangler('whoami').texto)) salir('Este computador no tiene permiso en Cloudflare todavía. Corre:  npx wrangler login');

    const claves = {};
    let publica = valorDe('PUSH', 'clave');
    if (!publica || process.argv.includes('--avisos-nuevos')) {
        const jwk = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ format: 'jwk' });
        publica = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]).toString('base64url');
        claves.PUSH_PRIVADA = jwk.d;
    }

    const ficha = JSON.parse(fs.readFileSync(FICHA, 'utf8'));
    ficha.vars.PUSH_PUBLICA = publica;
    fs.writeFileSync(FICHA, JSON.stringify(ficha, null, 4) + '\n');

    /* El correo también es al azar y no se publica: quien lo supiera
       podría equivocarse de clave a propósito hasta que Google bloqueara
       la cuenta. No es un buzón de verdad ni hace falta que lo sea. */
    claves.NUBE_CORREO = `portero-${randomBytes(4).toString('hex')}@carbon.local`;
    claves.NUBE_CLAVE  = randomBytes(24).toString('base64url');

    console.log('Subiendo el portero…');
    const sube = wrangler('deploy');
    const url = (/https:\/\/[a-z0-9.-]+\.workers\.dev/.exec(sube.texto) || [])[0];
    if (/register a (different )?(workers\.dev )?subdomain/i.test(sube.texto) && !url) {
        salir('Tu cuenta de Cloudflare todavía no tiene nombre para sus direcciones (….workers.dev).\n' +
              'Se pone una sola vez, en dash.cloudflare.com → Workers. Después corre esto otra vez.');
    }
    if (!sube.ok || !url) salir('No se pudo subir. Esto dijo Cloudflare:\n\n' + sube.texto.slice(-1500));

    const guarda = wrangler('secret bulk', JSON.stringify(claves));
    if (!guarda.ok) salir('Se subió, pero no se guardaron sus claves. Esto dijo Cloudflare:\n\n' + guarda.texto.slice(-1500));
    /* La página se entera al final: con la mitad pública apuntada y la
       privada sin guardar, los celulares se apuntarían a una clave que
       nadie tiene. */
    ponerValor('PUSH', 'clave', publica);
    ponerValor('PORTERO', 'url', url);

    fs.writeFileSync(NOTA, [
        'LA CUENTA DEL PORTERO', '',
        'En Firebase: Authentication → Usuarios → Agregar usuario.', '',
        'Correo:', claves.NUBE_CORREO, '',
        'Contraseña:', claves.NUBE_CLAVE, '', '',
        'Copia y pega las dos cosas tal cual y toca "Agregar usuario".',
        'No hace falta guardarlas: este archivo se borra solo en el paso siguiente.', ''
    ].join('\r\n'), { mode: 0o600 });
    if (process.platform === 'win32' && !process.argv.includes('--sin-abrir')) spawn('notepad', [NOTA], { detached: true, stdio: 'ignore' }).unref();

    console.log(`\nEl portero ya está en ${url}`);
    console.log('Su correo y su contraseña están en el Bloc de notas que se acaba de abrir.');
    console.log('Cuando la cuenta esté creada en Firebase:  node portero/montar.js --poner');
}

/* ============================================================
   2. CONECTARLO

   La página tiene que saber la dirección, cada una tiene que dejarla
   pasar en su política, y las reglas tienen que conocer su cuenta. Las
   tres cosas van juntas: la prueba lo comprueba.
   ============================================================ */

async function conectar() {
    const url = valorDe('PORTERO', 'url');
    if (!url) salir('Todavía no se ha subido. Primero:  node portero/montar.js');

    const salud = await fetch(url + '/salud').then(r => r.json()).catch(() => null);
    if (!salud) salir('El portero no contesta en ' + url + '. Recién subido puede tardar un minuto: vuelve a intentarlo.');
    if (!salud.nube) salir('El portero está, pero Firebase no lo deja entrar: la cuenta no existe todavía, o el correo o la\ncontraseña no quedaron iguales. Si se acaba de crear, espera medio minuto y vuelve a intentarlo.');
    if (!salud.avisos) salir('Al portero le falta la clave de los avisos. Corre:  node portero/montar.js --avisos-nuevos');
    if (!/^[A-Za-z0-9]{20,40}$/.test(salud.uid)) salir('El portero contestó algo raro. No se cambió nada.');

    PAGINAS.forEach(p => {
        const antes = leer(p + '.html');
        const luego = antes.replace(/(connect-src [^;]*?)( https:\/\/[a-z0-9.-]+\.workers\.dev)?;/, `$1 ${url};`);
        if (!luego.includes(` ${url};`)) salir(`No encuentro la política de ${p}.html.`);
        poner(p + '.html', luego);
    });

    // La cuenta del portero es la única que puede ocupar un cupo: de ahí se sabe cuál había
    const reglas = leer('firebase-rules.json');
    const era = /auth\.uid == '([^']+)'/.exec(JSON.parse(reglas).rules.cupos.$n['.write'])[1];
    poner('firebase-rules.json', reglas.split(era).join(salud.uid));

    fs.rmSync(NOTA, { force: true });
    console.log('\nConectado. Quedan tres cosas, en este orden:');
    console.log('  1. python scripts/version.py  y  node scripts/probar.js');
    console.log('  2. publicar la página');
    console.log('  3. DESPUÉS, copiar firebase-rules.json en la consola de Firebase y publicarlo');
}

if (process.argv.includes('--poner')) conectar(); else subir();
