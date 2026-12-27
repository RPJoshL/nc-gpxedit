import * as L from 'leaflet';

export class MousePositionControl extends L.Control {
    private container?: HTMLElement;

    onAdd(map: L.Map): HTMLElement {
        this.container = L.DomUtil.create(
            'div',
            'leaflet-control-mouseposition'
        );

        this.container.textContent = 'Unavailable';

        map.on('mousemove', this.onMouseMove, this);

        return this.container;
    }

    onRemove(map: L.Map): void {
        map.off('mousemove', this.onMouseMove, this);
    }

    private onMouseMove(e: L.LeafletMouseEvent): void {
        if (!this.container) return;

        this.container.textContent =
            `${e.latlng.lat.toFixed(5)} : ${e.latlng.lng.toFixed(5)}`;
    }
}

export interface LinearMeasurementOptions extends L.ControlOptions {
    unitSystem?: 'imperial' | 'metric';
    color?: string;
    contrastingColor?: string;
    show_last_node?: boolean;
    show_azimut?: boolean;
}

interface Measurement {
    scalar: number;
    unit: string;
}

interface SelectedMeasurement {
    total: Measurement;
    total_label: L.Marker;
    unit: number;
    sub_unit: number;
}

type MeasurementLayer = L.CircleMarker | L.Polyline | L.Marker;

export class LinearMeasurement extends L.Control {

    options: Required<LinearMeasurementOptions> = {
        position: 'topleft',
        unitSystem: 'imperial',
        color: '#4D90FE',
        contrastingColor: '#fff',
        show_last_node: false,
        show_azimut: false
    };

    private readonly clickSpeed = 200;

	private _map!: L.Map;
    private mainLayer: L.FeatureGroup | null = null;
    private layer: L.FeatureGroup | null = null;

    private prevLatlng: L.LatLng | null = null;
    private poly: L.Polyline | null = null;
    private multi: L.Polyline | null = null;

    private latlngs: L.LatLng[] | null = null;
    private latlngsList: L.LatLng[][] = [];

    private sum = 0;
    private distance = 0;
    private separation = 1;

    private last = 0;
    private fixedLast = 0;

    private totalIcon: L.DivIcon | null = null;
    private total: L.Marker | null = null;
    private lastCircle: L.CircleMarker | null = null;

    private clickHandle: ReturnType<typeof setTimeout> | null = null;

    private UNIT_CONV = 1000;
    private SUB_UNIT_CONV = 1000;
    private UNIT = 'km';
    private SUB_UNIT = 'm';

    private measure: Measurement = {
        scalar: 0,
        unit: 'm'
    };

    private lastAzimut = 0;

    private link: HTMLElement | null = null;

    private readonly clickEventFn = (e: L.LeafletMouseEvent): void => {
        if (this.clickHandle !== null) {
            clearTimeout(this.clickHandle);
            this.clickHandle = null;

            if (this.options.show_last_node) {
                this.preClick(e);
                this.getMouseClickHandler(e);
            }

            this.getDblClickHandler(e);
        } else {
            this.preClick(e);

            this.clickHandle = setTimeout(() => {
                this.getMouseClickHandler(e);
                this.clickHandle = null;
            }, this.clickSpeed);
        }
    };

    private readonly moveEventFn = (e: L.LeafletMouseEvent): void => {
        if (this.clickHandle === null) {
            this.getMouseMoveHandler(e);
        }
    };

    private readonly keyDownFn = (e: L.LeafletEvent & {
        originalEvent: KeyboardEvent;
    }): void => {
        const originalEvent = e.originalEvent;

        // Ctrl-X / Cmd-X cancels the current measurement
        if (
            (originalEvent.ctrlKey || originalEvent.metaKey) &&
            originalEvent.key.toLowerCase() === 'x'
        ) {
            if (this.layer) {
                this.layer.off('click');
                this.layer.off('keydown');

                this.mainLayer?.removeLayer(this.layer);

                L.DomEvent.stop(e);
                this.resetRuler(false);
            }
        }
    };

    constructor(options?: LinearMeasurementOptions) {
        super(options);

        L.setOptions(this, options);

        if (!this.options.color.startsWith('#')) {
            this.options.color = '#' + this.options.color;
        }

        this.options.contrastingColor = this.getContrastingColor(
            this.options.color
        );
    }

    onAdd(map: L.Map): HTMLElement {
        const container = L.DomUtil.create(
            'div',
            'leaflet-control leaflet-bar'
        );

        const link = L.DomUtil.create('a', 'icon-ruler', container);

        this.link = link;

        link.href = '#';
        link.title = 'Toggle measurement tool';

        L.DomEvent.on(link, 'click', L.DomEvent.stop);

        L.DomEvent.on(link, 'click', () => {
            if (L.DomUtil.hasClass(link, 'icon-active')) {
                this.resetRuler(!!this.mainLayer);

                L.DomUtil.removeClass(link, 'icon-active');
                L.DomUtil.removeClass(map.getContainer(), 'ruler-map');
            } else {
                this.initRuler();

                L.DomUtil.addClass(link, 'icon-active');
                L.DomUtil.addClass(map.getContainer(), 'ruler-map');
            }
        });

        return container;
    }

    onRemove(map: L.Map): void {
        this.resetRuler(!!this.mainLayer);

        if (this.link) {
            L.DomEvent.off(this.link);
            this.link = null;
        }

        L.DomUtil.removeClass(map.getContainer(), 'ruler-map');
    }

    private getContrastingColor(color: string): string {
        const rgb = this.hexToRGBArray(color.replace('#', ''));

        const luma =
            0.2126 * rgb[0] +
            0.7152 * rgb[1] +
            0.0722 * rgb[2];

        return luma >= 165 ? '#000' : '#fff';
    }

    private hexToRGBArray(color: string): number[] {
        if (color.length === 3) {
            color = color
                .split('')
                .map(c => c + c)
                .join('');
        } else if (color.length !== 6) {
            throw new Error('Invalid hex color: ' + color);
        }

        return [
            parseInt(color.substring(0, 2), 16),
            parseInt(color.substring(2, 4), 16),
            parseInt(color.substring(4, 6), 16)
        ];
    }

    private initRuler(): void {
        const map = this._map;

        this.mainLayer = L.featureGroup();
        this.mainLayer.addTo(map);

        map.touchZoom.disable();
        map.doubleClickZoom.disable();
        map.boxZoom.disable();
        map.keyboard.disable();

        if ((map as any).tap) {
            (map as any).tap.disable();
        }

        map.on('click', this.clickEventFn, this);
        map.on('mousemove', this.moveEventFn, this);
        map.on('keydown', this.keyDownFn, this);

        this.resetRuler();
    }

    private initLayer(): void {
        this.layer = L.featureGroup();
        this.layer.addTo(this.mainLayer!);

        this.layer.on('selected', this.layerSelected, this);
        this.layer.on('click', this.clickEventFn, this);
    }

    private resetRuler(resetLayer = false): void {
        const map = this._map;

        if (resetLayer) {
            map.off('click', this.clickEventFn, this);
            map.off('mousemove', this.moveEventFn, this);
            map.off('keydown', this.keyDownFn, this);

            if (this.clickHandle !== null) {
                clearTimeout(this.clickHandle);
                this.clickHandle = null;
            }

            if (this.mainLayer) {
                map.removeLayer(this.mainLayer);
            }

            this.mainLayer = null;

            map.touchZoom.enable();
            map.doubleClickZoom.enable();
            map.boxZoom.enable();
            map.keyboard.enable();

            if ((map as any).tap) {
                (map as any).tap.enable();
            }
        }

        this.layer = null;
        this.prevLatlng = null;
        this.poly = null;
        this.multi = null;
        this.latlngs = null;
        this.latlngsList = [];

        this.sum = 0;
        this.distance = 0;
        this.separation = 1;

        this.last = 0;
        this.fixedLast = 0;

        this.totalIcon = null;
        this.total = null;
        this.lastCircle = null;

        if (this.options.unitSystem === 'imperial') {
            this.UNIT_CONV = 1609.344;
            this.SUB_UNIT_CONV = 5280;
            this.UNIT = 'mi';
            this.SUB_UNIT = 'ft';
        } else {
            this.UNIT_CONV = 1000;
            this.SUB_UNIT_CONV = 1000;
            this.UNIT = 'km';
            this.SUB_UNIT = 'm';
        }

        this.measure = {
            scalar: 0,
            unit: this.SUB_UNIT
        };
    }

    private cleanUpMarkers(fixed: boolean): void {
        const layer = this.layer;

        if (!layer) return;

        layer.eachLayer(l => {
            const item = l as MeasurementLayer & {
                options: L.LayerOptions & { type?: string };
            };

            if (item.options.type === 'tmp') {
                if (fixed) {
                    item.options.type = 'fixed';
                } else {
                    layer.removeLayer(item);
                }
            }
        });
    }

    private cleanUpFixed(): void {
        const layer = this.layer;

        if (!layer) return;

        layer.eachLayer(l => {
            const item = l as MeasurementLayer & {
                options: L.LayerOptions & { type?: string };
            };

            if (item.options.type === 'fixed') {
                layer.removeLayer(item);
            }
        });
    }

    private convertDots(): void {
        const layer = this.layer;

        if (!layer) return;

        layer.eachLayer(l => {
            const item = l as L.CircleMarker & {
                options: {
                    type?: string;
                    marker?: L.Marker;
                    label?: string;
                };
            };

            if (item.options.type !== 'dot') return;

            const marker = item.options.marker;
            const icon = marker?.options.icon as L.DivIcon | undefined;
            const html = icon?.options.html ?? '';

            if (!html || (html as any).indexOf(this.measure.unit) !== -1) return;

            const str = item.options.label ?? '';
            const parts = str.split(' ');

            const value = parseFloat(parts[0]);
            const unit = parts[1];

            let label = '';

            if (str.indexOf(this.measure.unit) !== -1) {
                label = str;
            } else if (unit === this.UNIT) {
                label = (value * this.SUB_UNIT_CONV).toFixed(2) + ' ' + this.SUB_UNIT;
            } else if (unit === this.SUB_UNIT) {
                label = (value / this.SUB_UNIT_CONV).toFixed(2) + ' ' + this.UNIT;
            }

            const newIcon = L.divIcon({
                className: 'total-popup-label',
                html: label
            });

            marker?.setIcon(newIcon);
        });
    }

    private displayMarkers(
        latlngs: L.LatLng[],
        multi: boolean,
        sum: number
    ): number {
        let x: number;
        let y: number;
        let label: string;
        let ratio: number;
        let point: L.Point;

        let latlng = latlngs[latlngs.length - 1];
        const prevLatlng = latlngs[0];

        const original = prevLatlng.distanceTo(latlng) / this.UNIT_CONV;
        let dis = original;

        const p2 = this._map.latLngToContainerPoint(latlng);
        const p1 = this._map.latLngToContainerPoint(prevLatlng);

        let unit = 1;

        if (this.measure.unit === this.SUB_UNIT) {
            unit = this.SUB_UNIT_CONV;
            dis *= unit;
        }

        const t = sum * unit + dis;
        const qu = sum * unit;

        for (let q = Math.floor(qu); q < t; q++) {
            ratio = (t - q) / dis;

            if (q % this.separation || q < qu) {
                continue;
            }

            x = p2.x - ratio * (p2.x - p1.x);
            y = p2.y - ratio * (p2.y - p1.y);

            point = L.point(x, y);

            // Convert marker position back to geographic coordinates
            latlng = this._map.containerPointToLatLng(point);

            label = q + ' ' + this.measure.unit;

            this.renderCircle(
                latlng,
                0,
                this.layer!,
                multi ? 'fixed' : 'tmp',
                label
            );

            this.last = t;
        }

        return original;
    }

    private renderCircle(
        latLng: L.LatLng,
        radius: number,
        layer: L.FeatureGroup,
        type = 'circle',
        label?: string
    ): L.CircleMarker {
        const color = this.options.color;

        let nodeCls = '';
        let azimut = '';

        const options: L.CircleMarkerOptions & {
            type?: string;
            marker?: L.Marker;
            label?: string;
        } = {
            color,
            fillOpacity: 1,
            opacity: 1,
            fill: true,
            type
        };

        const a = this.prevLatlng
            ? this._map.latLngToContainerPoint(this.prevLatlng)
            : null;

        const b = this._map.latLngToContainerPoint(latLng);

        if (type === 'dot') {
            nodeCls = 'node-label';

            if (a && this.options.show_azimut) {
                azimut = ' <span class="azimut"> ' +
                    this.lastAzimut +
                    '&deg;</span>';
            }
        }

        const pointLatLng = this._map.containerPointToLatLng(b);

        if (label) {
            const icon = L.divIcon({
                className: 'total-popup-label ' + nodeCls,
                html: '<span style="color: ' +
                    color +
                    ';">' +
                    label +
                    azimut +
                    '</span>'
            });

            options.marker = L.marker(pointLatLng, {
                icon,
                type
            } as L.MarkerOptions).addTo(layer);

            options.label = label;
        }

        const circle = L.circleMarker(latLng, options);

        circle.setRadius(3);
        circle.addTo(layer);

        return circle;
    }

    private getAzimut(a: L.Point, b: L.Point): number {
        let deg = 0;

        deg = Math.trunc(
            Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI
        );

        if (deg > 0) {
            deg += 90;
        } else if (deg < 0) {
            deg = Math.abs(deg);

            if (deg <= 90) {
                deg = 90 - deg;
            } else {
                deg = 360 - (deg - 90);
            }
        }

        this.lastAzimut = deg;

        return deg;
    }

    private renderPolyline(
        latLngs: L.LatLng[],
        dashArray: string,
        layer: L.FeatureGroup
    ): L.Polyline {
        const poly = L.polyline(latLngs, {
            color: this.options.color,
            weight: 2,
            opacity: 1,
            dashArray
        });

        poly.addTo(layer);

        return poly;
    }

    private renderMultiPolyline(
        latLngs: L.LatLng[][],
        dashArray: string,
        layer: L.FeatureGroup
    ): L.Polyline {
        // Leaflet 1+ uses Polyline for multiple segments
        const multi = L.polyline(latLngs, {
            color: this.options.color,
            weight: 2,
            opacity: 1,
            dashArray
        });

        multi.addTo(layer);

        return multi;
    }

    private formatDistance(distance: number, precision: number): Measurement {
        const scalar = L.Util.formatNum(
            distance < 1
                ? distance * parseFloat(this.SUB_UNIT_CONV.toString())
                : distance,
            precision
        );

        const unit = distance < 1 ? this.SUB_UNIT : this.UNIT;

        return {
            scalar,
            unit
        };
    }

    private hasClass(target: EventTarget | null, classes: string[]): boolean {
        if (!(target instanceof HTMLElement)) return false;

        return classes.some(cls => L.DomUtil.hasClass(target, cls));
    }

    private preClick(e: L.LeafletMouseEvent): void {
        const target = e.originalEvent.target;

        if (this.hasClass(target, ['leaflet-popup', 'total-popup-content'])) {
            return;
        }

        if (!this.layer) {
            this.initLayer();
        }

        this.cleanUpMarkers(true);

        this.fixedLast = this.last;
        this.prevLatlng = e.latlng;
        this.sum = 0;
    }

    private getMouseClickHandler(e: L.LeafletMouseEvent): void {
        this.fixedLast = this.last;
        this.sum = 0;

        if (this.poly) {
            this.latlngsList.push(this.latlngs!);

            if (!this.multi) {
                this.multi = this.renderMultiPolyline(
                    this.latlngsList,
                    '5 5',
                    this.layer!
                );
            } else {
                this.multi.setLatLngs(this.latlngsList);
            }
        }

        for (const segment of this.latlngsList) {
            this.sum += segment[0].distanceTo(segment[1]) / this.UNIT_CONV;
        }

        let distance: number;

        if (this.measure.unit === this.SUB_UNIT) {
            distance = this.sum * this.SUB_UNIT_CONV;
        } else {
            distance = this.sum;
        }

        const scalar = distance.toFixed(2);

        this.renderCircle(
            e.latlng,
            0,
            this.layer!,
            'dot',
            parseInt(scalar) ? scalar + ' ' + this.measure.unit : ''
        );

        this.prevLatlng = e.latlng;
    }

    private getMouseMoveHandler(e: L.LeafletMouseEvent): void {
        let azimut = '';

        if (!this.prevLatlng) return;

        const latLng = e.latlng;

        this.latlngs = [this.prevLatlng, latLng];

        if (!this.poly) {
            this.poly = this.renderPolyline(
                this.latlngs,
                '5 5',
                this.layer!
            );
        } else {
            this.poly.setLatLngs(this.latlngs);
        }

        this.distance =
            parseFloat(this.prevLatlng.distanceTo(e.latlng).toString()) /
            this.UNIT_CONV;

        this.measure = this.formatDistance(
            this.distance + this.sum,
            2
        );

        const a = this._map.latLngToContainerPoint(this.prevLatlng);
        const b = this._map.latLngToContainerPoint(latLng);

        if (this.options.show_azimut) {
            const style = 'color: ' + this.options.contrastingColor + ';';

            azimut =
                ' <span class="azimut azimut-final" style="' +
                style +
                '"> &nbsp; ' +
                this.getAzimut(a, b) +
                '&deg;</span>';
        }

        const label = this.measure.scalar + ' ' + this.measure.unit;

        const html =
            '<span class="total-popup-content" style="background-color:' +
            this.options.color +
            '; color: ' +
            this.options.contrastingColor +
            '">' +
            label +
            azimut +
            '</span>';

        if (!this.total) {
            this.totalIcon = L.divIcon({
                className: 'total-popup',
                html
            });

            this.total = L.marker(e.latlng, {
                icon: this.totalIcon,
                interactive: true
            }).addTo(this.layer!);
        } else {
            this.totalIcon = L.divIcon({
                className: 'total-popup',
                html
            });

            this.total.setLatLng(e.latlng);
            this.total.setIcon(this.totalIcon);
        }

        // Calculate marker separation based on distance
        const ds = this.measure.scalar;
        const oldSeparation = this.separation;

        const digits = parseInt(ds.toString()).toString().length;
        const num = Math.pow(10, digits);

        const real = ds > num / 2
            ? num / 10
            : num / 20;

        this.separation = real;

        // Re-space markers if the segment length changes
        if (oldSeparation !== this.separation && this.fixedLast) {
            this.cleanUpMarkers(false);
            this.cleanUpFixed();

            const multiLatLngs = this.multi!.getLatLngs() as L.LatLng[][];

            let dimension = 0;

            for (const segment of multiLatLngs) {
                dimension += this.displayMarkers(
                    segment,
                    true,
                    dimension
                );
            }

            this.displayMarkers(
                this.poly.getLatLngs() as L.LatLng[],
                false,
                this.sum
            );

            this.convertDots();
        } else {
            this.cleanUpMarkers(false);

            this.displayMarkers(
                this.poly.getLatLngs() as L.LatLng[],
                false,
                this.sum
            );
        }
    }

    private getDblClickHandler(e: L.LeafletMouseEvent): void {
        let azimut = '';

        if (!this.total) return;

        this.layer!.off('click');
        this.layer!.off('keydown');

        L.DomEvent.stop(e);

        if (this.options.show_azimut) {
            const style = 'color: ' + this.options.contrastingColor + ';';

            azimut =
                ' <span class="azimut azimut-final" style="' +
                style +
                '"> &nbsp; ' +
                this.lastAzimut +
                '&deg;</span>';
        }

        const workspace = this.layer!;
        const label =
            this.measure.scalar + ' ' + this.measure.unit + ' ';

        const totalScalar = this.measure.unit === this.SUB_UNIT
            ? this.measure.scalar / this.UNIT_CONV
            : this.measure.scalar;

        const totalLabel = this.total;

        const html = [
            '<div class="total-popup-content" style="background-color:' +
                this.options.color +
                '; color: ' +
                this.options.contrastingColor +
                '">' +
                label +
                azimut,
            '  <svg class="close" viewbox="0 0 45 35">',
            '   <path style="stroke: ' +
                this.options.contrastingColor +
                '" class="close" d="M 10,10 L 30,30 M 30,10 L 10,30" />',
            '  </svg>',
            '</div>'
        ].join('');

        this.totalIcon = L.divIcon({
            className: 'total-popup',
            html
        });

        this.total.setIcon(this.totalIcon);

        const data: SelectedMeasurement = {
            total: this.measure,
            total_label: totalLabel,
            unit: this.UNIT_CONV,
            sub_unit: this.SUB_UNIT_CONV
        };

        const fireSelected = (event: L.LeafletMouseEvent): void => {
            if (L.DomUtil.hasClass(
                event.originalEvent.target as HTMLElement,
                'close'
            )) {
                this.mainLayer?.removeLayer(workspace);
            } else {
                workspace.fireEvent('selected', data);
            }
        };

        workspace.on('click', fireSelected);
        workspace.fireEvent('selected', data);

        this.resetRuler(false);
    }

    private purgeLayers(layers: (L.Layer | null | undefined)[]): void {
        for (const layer of layers) {
            if (layer) {
                this.layer?.removeLayer(layer);
            }
        }
    }

    private layerSelected(_e: L.LeafletEvent): void {
        // Override this method if selected measurement data is needed.
    }
}

interface ActiveLayerEntry {
    name: string
    layer: L.Layer
    overlay: boolean
}

type LayerCollection =
    | ActiveLayerEntry[]
    | Record<string, ActiveLayerEntry>

interface LayersControlInternals {
    _layers: LayerCollection
    _map: L.Map
    _section?: HTMLElement
    _form: HTMLFormElement
    _handlingClick: boolean
}

export class ActiveLayers extends L.Control.Layers {

    private _activeBaseLayer!: ActiveLayerEntry
    private _activeOverlayLayers: Record<number, ActiveLayerEntry> = {}

    private get internals(): LayersControlInternals {
        return this as unknown as LayersControlInternals
    }

    /**
     * Get currently active base layer on the map.
     */
    getActiveBaseLayer(): ActiveLayerEntry {
        return this._activeBaseLayer
    }

    /**
     * Get currently active overlay layers on the map.
     * Keys are Leaflet layer IDs.
     */
    getActiveOverlayLayers(): Record<number, ActiveLayerEntry> {
        return this._activeOverlayLayers
    }

    override onAdd(map: L.Map): HTMLElement {
        const container = super.onAdd!(map)

        this._activeBaseLayer = this._findActiveBaseLayer()
        this._activeOverlayLayers = this._findActiveOverlayLayers()

        return container
    }

    private _findActiveBaseLayer(): ActiveLayerEntry {
        const layers = this.internals._layers as ActiveLayerEntry[]

        for (const layer of layers) {
            if (!layer.overlay && this.internals._map.hasLayer(layer.layer)) {
                return layer
            }
        }

        throw new Error("Control doesn't have any active base layer!")
    }

    private _findActiveOverlayLayers(): Record<number, ActiveLayerEntry> {
        const result: Record<number, ActiveLayerEntry> = {}
        const layers = this.internals._layers as ActiveLayerEntry[]

        for (const layer of layers) {
            if (layer.overlay && this.internals._map.hasLayer(layer.layer)) {
                result[L.stamp(layer.layer)] = layer
            }
        }

        return result
    }

    /**
     * Called when a layer is changed.
     */
    protected _onLayerChange(...args: unknown[]): void {
        ;(L.Control.Layers.prototype as any)._onLayerChange.apply(this, args)
        this._recountLayers()
    }

    /**
     * Called when the user clicks a layer input.
     */
    protected _onInputClick(): void {
        this.internals._handlingClick = true

        this._recountLayers()

        ;(L.Control.Layers.prototype as any)._onInputClick.call(this)

        this.internals._handlingClick = false
    }

    /**
     * Update the internally tracked active layers.
     */
    private _recountLayers(): void {
        const internals = this.internals

        const inputs = (
            internals._section ?? internals._form
        ).getElementsByTagName('input')

        const layers = internals._layers
        const isArray = Array.isArray(layers)

        for (let i = 0; i < inputs.length; i++) {
            const input = inputs[i]

            const obj = isArray
                ? (layers as ActiveLayerEntry[])[i]
                : (layers as Record<string, ActiveLayerEntry>)[
                    (input as HTMLInputElement & { layerId: string }).layerId
                ]

            if (!obj) {
                continue
            }

            const layerIsOnMap = internals._map.hasLayer(obj.layer)

            if (input.checked && !layerIsOnMap) {
                if (obj.overlay) {
                    this._activeOverlayLayers[L.stamp(obj.layer)] = obj
                } else {
                    this._activeBaseLayer = obj
                }
            } else if (!input.checked && layerIsOnMap) {
                if (obj.overlay) {
                    delete this._activeOverlayLayers[L.stamp(obj.layer)]
                }
            }
        }
    }
}

/**
 * Factory function, equivalent to L.control.activeLayers().
 */
export function activeLayers(
    baseLayers: L.Control.LayersObject,
    overlays?: L.Control.LayersObject,
    options?: L.Control.LayersOptions
): ActiveLayers {
    return new ActiveLayers(baseLayers, overlays, options)
}

export interface MiniMapOptions extends L.ControlOptions {
    /** Size of the minimap in pixels */
    width?: number
    height?: number
    /** Size of the minimap when collapsed */
    collapsedWidth?: number
    collapsedHeight?: number
    /** Show a toggle button which collapses the minimap */
    toggleDisplay?: boolean
    /** Start collapsed */
    minimized?: boolean
    /** Offset between the main map zoom level and the minimap zoom level */
    zoomLevelOffset?: number
    autoToggleDisplay?: boolean
    strings?: {
        hideText: string
        showText: string
    }
}

const MINIMAP_COLLAPSED_CORNER = 'leaflet-control-minimap-toggle-display-bottomright'

/**
 * Minimap control (replacement for leaflet-minimap): shows a small copy of
 * the map with the current view rectangle and lets the user pan/zoom the
 * main map through it.
 */
export class MiniMapControl extends L.Control {
    declare options: MiniMapOptions

    private layer: L.Layer
    private container: HTMLElement | null = null
    private miniMap: L.Map | null = null
    private aimingRect: L.Rectangle | null = null
    private shadowRect: L.Rectangle | null = null
    private toggleButton: HTMLAnchorElement | null = null
    private mainMap: L.Map | null = null
    private minimized = false
    private userToggledDisplay = false
    private mainMapMoving = false
    private miniMapMoving = false
    private lastAimingRectPosition: { sw: L.Point, ne: L.Point } | null = null
    private lastMiniMapZoom = 0
    /** Whether the minimap has a complete view and can project coordinates */
    private miniMapReady = false

    constructor(layer: L.Layer, options: MiniMapOptions = {}) {
        super()
        this.options = {
            position: 'bottomright',
            width: 150,
            height: 150,
            collapsedWidth: 19,
            collapsedHeight: 19,
            toggleDisplay: true,
            minimized: false,
            zoomLevelOffset: -5,
            autoToggleDisplay: false,
            ...options,
            strings: {
                hideText: options.strings?.hideText ?? 'Hide MiniMap',
                showText: options.strings?.showText ?? 'Show MiniMap',
            },
        }
        this.layer = layer
    }

    onAdd(map: L.Map): HTMLElement {
        this.mainMap = map
        this.container = L.DomUtil.create('div', 'leaflet-control-minimap')
        this.container.style.width = this.options.width! + 'px'
        this.container.style.height = this.options.height! + 'px'
        L.DomEvent.disableClickPropagation(this.container)
        L.DomEvent.on(this.container, 'mousewheel', L.DomEvent.stopPropagation)

        const miniMapOptions: L.MapOptions = {
            attributionControl: false,
            dragging: true,
            zoomControl: false,
            zoomAnimation: false,
            boxZoom: true,
            crs: map.options.crs,
        }
        this.miniMap = new L.Map(this.container, miniMapOptions)
        this.miniMap.addLayer(this.layer)

        if (this.options.toggleDisplay) {
            this.addToggleButton()
        }

        this.aimingRect = L.rectangle(map.getBounds(), {
            color: 'rgba(0, 0, 0, 0.2)',
            weight: 1,
            fillOpacity: 0,
            interactive: false,
        }).addTo(this.miniMap)
        this.shadowRect = L.rectangle(map.getBounds(), {
            color: 'rgba(0, 0, 0, 0.5)',
            weight: 1,
            fillOpacity: 0,
            interactive: false,
        }).addTo(this.miniMap)

        // the minimap is only driven by the main map, never the other way
        // round, so it reacts to every main map move as well (including the
        // very first setView, which resets the map without firing 'moveend')
        map.on('moveend', this.onMainMapMoved, this)
        map.on('move', this.onMainMapMoving, this)
        this.miniMap.on('movestart', this.onMiniMapMoveStarted, this)
        this.miniMap.on('move', this.onMiniMapMoving, this)
        this.miniMap.on('moveend', this.onMiniMapMoved, this)

        this.container.style.visibility = 'hidden'

        return this.container
    }

    onRemove(map: L.Map): void {
        map.off('moveend', this.onMainMapMoved, this)
        map.off('move', this.onMainMapMoving, this)
        if (this.miniMap) {
            this.miniMap.off('movestart', this.onMiniMapMoveStarted, this)
            this.miniMap.off('move', this.onMiniMapMoving, this)
            this.miniMap.off('moveend', this.onMiniMapMoved, this)
            this.miniMap.removeLayer(this.layer)
        }
        this.mainMap = null
        this.container = null
        this.miniMap = null
    }

    /** Synchronizes the minimap with the main map after it got attached */
    addTo(map: L.Map): this {
        L.Control.prototype.addTo.call(this, map)

        const center = map.getCenter()
        this.aimingRect?.setBounds(map.getBounds())
        this.mainMapMoving = false
        this.miniMapMoving = false
        this.miniMap?.setView(center, this.decideZoom(true))
        this.miniMapReady = true
        if (this.container) {
            this.container.style.visibility = ''
        }

        return this
    }

    /** Replaces the layer shown on the minimap */
    changeLayer(layer: L.Layer): void {
        if (this.miniMap) {
            this.miniMap.removeLayer(this.layer)
            this.layer = layer
            this.miniMap.addLayer(this.layer)
        }
    }

    /** Hides or shows the minimap (bound to the toggle button and "m") */
    toggleDisplay(): void {
        this.userToggledDisplay = true
        if (this.minimized) {
            this.restore()
        } else {
            this.minimize()
        }
    }

    private addToggleButton(): void {
        const link = L.DomUtil.create('a', 'leaflet-control-minimap-toggle-display ' + MINIMAP_COLLAPSED_CORNER, this.container ?? undefined) as HTMLAnchorElement
        link.innerHTML = ''
        link.href = '#'
        link.title = this.minimized ? this.options.strings!.showText : this.options.strings!.hideText
        link.style.width = this.options.collapsedWidth! + 'px'
        link.style.height = this.options.collapsedHeight! + 'px'

        const stop = L.DomEvent.stopPropagation
        L.DomEvent
            .on(link, 'click', stop)
            .on(link, 'mousedown', stop)
            .on(link, 'dblclick', stop)
            .on(link, 'click', L.DomEvent.preventDefault)
            .on(link, 'click', () => this.toggleDisplay(), this)

        this.toggleButton = link
    }

    private minimize(): void {
        if (!this.container) {
            return
        }
        if (this.options.toggleDisplay && this.toggleButton) {
            this.container.style.width = this.options.collapsedWidth! + 'px'
            this.container.style.height = this.options.collapsedHeight! + 'px'
            this.toggleButton.classList.add('minimized-bottomright')
            this.toggleButton.title = this.options.strings!.showText
        } else {
            this.container.style.display = 'none'
        }
        this.minimized = true
    }

    private restore(): void {
        if (!this.container) {
            return
        }
        if (this.options.toggleDisplay && this.toggleButton) {
            this.container.style.width = this.options.width! + 'px'
            this.container.style.height = this.options.height! + 'px'
            this.toggleButton.classList.remove('minimized-bottomright')
            this.toggleButton.title = this.options.strings!.hideText
        } else {
            this.container.style.display = 'block'
        }
        this.minimized = false
    }

    private onMainMapMoved(): void {
        if (!this.miniMap || !this.mainMap || !this.miniMapReady) {
            return
        }

        if (!this.miniMapMoving) {
            const center = this.mainMap.getCenter()
            this.mainMapMoving = true
            this.aimingRect?.setBounds(this.mainMap.getBounds())
            this.miniMap.setView(center, this.decideZoom(true))
        } else {
            this.miniMapMoving = false
        }

        this.aimingRect?.setBounds(this.mainMap.getBounds())
    }

    private onMainMapMoving(): void {
        if (this.mainMap && this.miniMapReady) {
            this.aimingRect?.setBounds(this.mainMap.getBounds())
        }
    }

    private onMiniMapMoveStarted(): void {
        if (!this.miniMap || !this.aimingRect || !this.miniMapReady) {
            return
        }
        const bounds = this.aimingRect.getBounds()
        if (!bounds.isValid()) {
            return
        }
        // Do not try to project while the minimap view is incomplete
        if (!(this.miniMap as any)._loaded || !(this.miniMap as any)._pixelOrigin || !(this.miniMap as any)._mapPane) {
            return
        }
        const sw = this.miniMap.latLngToContainerPoint(bounds.getSouthWest())
        const ne = this.miniMap.latLngToContainerPoint(bounds.getNorthEast())
        this.lastAimingRectPosition = { sw, ne }
    }

    private onMiniMapMoving(): void {
        if (!this.miniMap || !this.shadowRect || this.mainMapMoving || !this.lastAimingRectPosition) {
            return
        }

        // Note: the rectangle will disappear from overlay pane after it was completeley moved out.
        // It's too hacky to fix this problem :)
        this.shadowRect.setBounds(new L.LatLngBounds(
            this.miniMap.containerPointToLatLng(this.lastAimingRectPosition.sw),
            this.miniMap.containerPointToLatLng(this.lastAimingRectPosition.ne)
        ))
        this.shadowRect.setStyle({ opacity: 1, fillOpacity: 0.3 })
    }

    private onMiniMapMoved(): void {
        if (!this.miniMap || !this.mainMap || !this.miniMapReady) {
            return
        }

        if (!this.mainMapMoving) {
            this.miniMapMoving = true
            this.mainMap.setView(this.miniMap.getCenter(), this.decideZoom(false))
            this.shadowRect?.setStyle({ opacity: 0, fillOpacity: 0 })
        } else {
            this.mainMapMoving = false
        }
    }

    private decideZoom(fromMainToMini: boolean): number {
        if (!this.mainMap || !this.miniMap) {
            return 0
        }
        if (fromMainToMini) {
            return this.mainMap.getZoom() + this.options.zoomLevelOffset!
        }

        const proposedZoom = this.miniMap.getZoom() - this.options.zoomLevelOffset!
        let target = proposedZoom
        const currentDiff = this.miniMap.getZoom() - this.mainMap.getZoom()
        if (currentDiff > this.options.zoomLevelOffset!
            && this.mainMap.getZoom() < this.miniMap.getMinZoom() - this.options.zoomLevelOffset!) {
            if (this.miniMap.getZoom() > this.lastMiniMapZoom) {
                target = this.mainMap.getZoom() + 1
                this.miniMap.setZoom(this.miniMap.getZoom() - 1)
            } else {
                target = this.mainMap.getZoom()
            }
        }
        this.lastMiniMapZoom = this.miniMap.getZoom()
        return target
    }
}
