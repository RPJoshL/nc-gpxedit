import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { copyFileSync, existsSync, unlinkSync } from 'node:fs'

const outDir = resolve(__dirname, 'js')
const cssDir = resolve(__dirname, 'css')

export default defineConfig({
    // Some bundled dependencies reference process.env at runtime. 
    // We replace those with browser-safe literals
    define: {
        'process.env.NODE_ENV': JSON.stringify('production'),
        'process.env': '({})',
        'process.platform': '"browser"',
        'process.nextTick': 'undefined',
    },
    plugins: [{
        name: 'gpxedit-move-styles',
        apply: 'build',
        // Nextcloud's style() helper only loads files from css/, so the
        // stylesheet emitted in js/ is copied over there after the build
        closeBundle() {
            const viteOutDir = process.env.VITE_OUT_DIR || outDir
            for (const dir of new Set([viteOutDir, outDir])) {
                const source = resolve(dir, 'gpxedit-packages.css')
                if (existsSync(source)) {
                    copyFileSync(source, resolve(cssDir, 'gpxedit-packages.css'))
                    unlinkSync(source)
                    console.log('gpxedit: wrote styles to css/gpxedit-packages.css')
                }
            }
        },
    }],
    build: {
        outDir,
        // only clean the generated bundle (and its map), leave the legacy
        // plugin scripts alone
        emptyOutDir: false,
        sourcemap: true,
        minify: true,
        lib: {
            entry: resolve(__dirname, 'src/gpxedit.ts'),
            formats: ['iife'],
            name: 'GPXEdit',
            fileName: () => 'gpxedit.js',
        },
        cssCodeSplit: false,
        rollupOptions: {
            output: {
                assetFileNames: 'gpxedit-packages.[ext]',
            },
        },
    },
})
