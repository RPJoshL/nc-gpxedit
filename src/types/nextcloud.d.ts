declare const OC: {
    generateUrl: (url: string) => string
    [key: string]: any
}

declare const OCA: {
    Theming?: {
        color?: string
    }
    [key: string]: any
}

declare function t(app: string, text: string, vars?: Record<string, string | number>): string

