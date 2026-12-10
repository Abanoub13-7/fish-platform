import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
/**
 * Stamps the built worker with the bundle it ships with.
 *
 * The worker names its cache after that stamp, so a deploy is a new cache and the copy
 * from the deploy before it is deleted the moment the new worker takes over. Without
 * the stamp the worker would keep one cache name forever, and an old copy could sit on
 * a phone through any number of deploys.
 *
 * The push keys are stamped in the same pass because the worker cannot read a module:
 * they are the public half of the pair, the same values the page already ships.
 */
/**
 * The public VAPID key, from the one place the page already keeps it.
 *
 * The build used to take it from VITE_VAPID_PUBLIC_KEY alone, which is unset on Vercel,
 * so the worker shipped an empty key and its pushsubscriptionchange handler returned
 * before doing anything: a phone whose push endpoint rotated kept the dead one. Reading
 * the constant out of src/lib/push.ts keeps the worker and the page on the same key with
 * no second copy to drift.
 */
function vapidPublicKey() {
    var fromEnv = process.env.VITE_VAPID_PUBLIC_KEY;
    if (fromEnv)
        return fromEnv;
    try {
        var source = readFileSync(join(process.cwd(), 'src/lib/push.ts'), 'utf8');
        var match = source.match(/VAPID_PUBLIC_KEY\s*=\s*\n?\s*'([^']+)'/);
        return match ? match[1] : '';
    }
    catch (_a) {
        return '';
    }
}
function stampServiceWorker() {
    return {
        name: 'stamp-service-worker',
        apply: 'build',
        writeBundle: function () {
            var dist = join(process.cwd(), 'dist');
            var indexPath = join(dist, 'index.html');
            var html = existsSync(indexPath) ? readFileSync(indexPath, 'utf8') : '';
            var match = html.match(/assets\/index-([\w-]+)\.js/);
            var build = match ? match[1] : "t".concat(Date.now());
            var swPath = join(dist, 'sw.js');
            if (!existsSync(swPath))
                return;
            writeFileSync(swPath, readFileSync(swPath, 'utf8')
                .split('__BUILD_ID__').join(build)
                .split('__VAPID_PUBLIC_KEY__').join(vapidPublicKey())
                // The worker reports when the phone actually drew an alert, so the one hop no
                // server can see stops being a guess. Empty until the backend route exists.
                .split('__TRACE_URL__').join(process.env.VITE_TRACE_URL || '')
                .split('__TRACE_KEY__').join(process.env.VITE_TRACE_KEY || ''));
        },
    };
}
export default defineConfig({
    plugins: [react(), stampServiceWorker()],
    build: {
        rollupOptions: {
            output: {
                /**
                 * Three files instead of one, so the guest's first screen does not wait behind
                 * the parts it does not use yet:
                 *  - react: the framework, which never changes between deploys and stays cached
                 *    on the phone;
                 *  - appwrite: the backend SDK, needed by every data read;
                 *  - the app's own code, which is what a deploy actually changes.
                 */
                manualChunks: {
                    react: ['react', 'react-dom', 'react-router-dom'],
                    appwrite: ['appwrite'],
                },
            },
        },
    },
});
