import axios from '@nextcloud/axios'
import * as L from 'leaflet'
import { generateUrl } from '@nextcloud/router'
import { FilePickerBuilder, FilePickerType, getFilePickerBuilder, showError, showSuccess } from '@nextcloud/dialogs'
import { ActiveLayers, LinearMeasurement, MiniMapControl, MousePositionControl } from './leaflet'

import "@geoman-io/leaflet-geoman-free";
import "@geoman-io/leaflet-geoman-free/dist/leaflet-geoman.css";

import { Geocoder } from 'leaflet-control-geocoder'
//import 'leaflet-control-geocoder/dist/Control.Geocoder.css'

import { LocateControl } from "leaflet.locatecontrol";
import "leaflet.locatecontrol/dist/L.Control.Locate.min.css";

import * as echarts from 'echarts/core'
import { LineChart } from 'echarts/charts'
import { GridComponent, TitleComponent, TooltipComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import 'echarts/theme/dark'
import { INode } from '@nextcloud/files'

echarts.use([LineChart, GridComponent, TitleComponent, TooltipComponent, CanvasRenderer])

// Leaflet plugins loaded as plain scripts extend the global Leaflet object
declare global {
    interface Window {
        L: typeof L
    }
}

/** Extra properties we attach to leaflet layers */
type GpxEditLayer = L.Layer & {
    gpxedit_id?: number
    type?: string
    _latlng?: L.LatLng
    _latlngs?: any[]
    _routePointCount?: number[]
    _markers?: L.Marker[]
    _layer?: GpxEditLayer
    bindTooltip?: (content: string, options?: any) => GpxEditLayer
    unbindTooltip?: () => GpxEditLayer
    setStyle?: (style: any) => GpxEditLayer
    setLatLngs?: (latlngs: any[]) => GpxEditLayer
    getLatLngs?: () => any[]
    setLatLng?: (latlng: L.LatLngExpression) => GpxEditLayer
    getLatLng?: () => L.LatLng
    setIcon?: (icon: L.Icon | L.DivIcon) => GpxEditLayer
    setRadius?: (radius: number) => GpxEditLayer
    bringToFront?: () => GpxEditLayer
    setContent?: (content: string) => GpxEditLayer
    addTo?: (map: L.Map) => GpxEditLayer
    remove?: () => GpxEditLayer
    fire?: (type: string, data?: any) => GpxEditLayer
    on?: (type: string, fn: (e: any) => void) => GpxEditLayer
}

interface DistanceInformation {
    distance: number
    duration: number
    elevationUp: number
    elevationDown: number
    lastDuration: number
    lastPoint: L.LatLng | null
    lastPointInformation: {
        distance: number
        duration: number
        elevationUp: number
        elevationDown: number
    } | null
}

interface GpxEditState {
    map: L.Map
    baseLayers: Record<string, L.Layer>
    overlayLayers: Record<string, L.Layer>
    restoredTileLayer: string | null
    drawLayer: L.FeatureGroup
    id: number
    layersData: Record<number, any>
    distanceTooltip: any
    lastDistanceInformation: DistanceInformation
    historyDistanceInformation: DistanceInformation[]
    elevationChart: {
        circleIndicator: any
        chart: any
    }
    username: string
    hovermiddlemarker: L.Events | null
    searchControl: L.Control | null
    locateControl: L.Control | null
    activeLayers: ActiveLayers | null
    minimapControl: MiniMapControl
    convertDDtoDM: (lat: number | string, lon: number | string) => string
}

(function (OC) {
    'use strict'

    const api = axios.create({
        baseURL: generateUrl('/apps/gpxedit/api'),
    })

    var gpxedit = {
        map: null,
        baseLayers: {},
        overlayLayers: {},
        restoredTileLayer: null,
        /** The layer for drawing markers and lines */
        drawLayer: null,
        id: 0,
        // indexed by gpxedit_id
        layersData: {},

        /** Distance tooltip when drawing a line */
        distanceTooltip: null,
        lastDistanceInformation: {
            distance: 0,
            duration: 0,
            elevationUp: 0,
            elevationDown: 0,

            lastDuration: 0,
            lastPoint: null,
            lastPointInformation: null
        },
        historyDistanceInformation: [],

        /** Generic elevation chart data */
        elevationChart: {
            circleIndicator: null,
            chart: null,
        },

        /** Unknown information */
        username: "",
        hovermiddlemarker: null,
        searchControl: null,
        locateControl: null,
        activeLayers: null,
        minimapControl: null,
        convertDDtoDM: null as unknown as (lat: number | string, lon: number | string) => string,
    } as unknown as GpxEditState;

    var symbolSelectClasses = {
        'unknown': 'unknown-select',
        'marker': 'marker-select',
        'Dot, White': 'dot-select',
        'Pin, Blue': 'pin-blue-select',
        'Pin, Green': 'pin-green-select',
        'Pin, Red': 'pin-red-select',
        'Flag, Green': 'flag-green-select',
        'Flag, Red': 'flag-red-select',
        'Flag, Blue': 'flag-blue-select',
        'Block, Blue': 'block-blue-select',
        'Block, Green': 'block-green-select',
        'Block, Red': 'block-red-select',
        'Blue Diamond': 'diamond-blue-select',
        'Green Diamond': 'diamond-green-select',
        'Red Diamond': 'diamond-red-select',
        'Residence': 'residence-select',
        'Drinking Water': 'drinking-water-select',
        'Trail Head': 'hike-select',
        'Bike Trail': 'bike-trail-select',
        'Campground': 'campground-select',
        'Bar': 'bar-select',
        'Skull and Crossbones': 'skullcross-select',
        'Geocache': 'geocache-select',
        'Geocache Found': 'geocache-open-select',
        'Medical Facility': 'medical-select',
        'Contact, Alien': 'contact-alien-select',
        'Contact, Big Ears': 'contact-bigears-select',
        'Contact, Female3': 'contact-female3-select',
        'Contact, Cat': 'contact-cat-select',
        'Contact, Dog': 'contact-dog-select',
    };

    var symbolIcons = {
        'marker': L.divIcon({
                className: 'leaflet-marker-blue',
                iconAnchor: [12, 41]
        }),
        'Dot, White': L.divIcon({
                iconSize: L.point(7,7),
        }),
        'Pin, Blue': L.divIcon({
            className: 'pin-blue',
            iconAnchor: [5, 30]
        }),
        'Pin, Green': L.divIcon({
            className: 'pin-green',
            iconAnchor: [5, 30]
        }),
        'Pin, Red': L.divIcon({
            className: 'pin-red',
            iconAnchor: [5, 30]
        }),
        'Flag, Green': L.divIcon({
            className: 'flag-green',
            iconAnchor: [1, 25]
        }),
        'Flag, Red': L.divIcon({
            className: 'flag-red',
            iconAnchor: [1, 25]
        }),
        'Flag, Blue': L.divIcon({
            className: 'flag-blue',
            iconAnchor: [1, 25]
        }),
        'Block, Blue': L.divIcon({
            className: 'block-blue',
            iconAnchor: [8, 8]
        }),
        'Block, Green': L.divIcon({
            className: 'block-green',
            iconAnchor: [8, 8]
        }),
        'Block, Red': L.divIcon({
            className: 'block-red',
            iconAnchor: [8, 8]
        }),
        'Blue Diamond': L.divIcon({
            className: 'diamond-blue',
            iconAnchor: [9, 9]
        }),
        'Green Diamond': L.divIcon({
            className: 'diamond-green',
            iconAnchor: [9, 9]
        }),
        'Red Diamond': L.divIcon({
            className: 'diamond-red',
            iconAnchor: [9, 9]
        }),
        'Residence': L.divIcon({
            className: 'residence',
            iconAnchor: [12, 12]
        }),
        'Drinking Water': L.divIcon({
            className: 'drinking-water',
            iconAnchor: [12, 12]
        }),
        'Trail Head': L.divIcon({
            className: 'hike',
            iconAnchor: [12, 12]
        }),
        'Bike Trail': L.divIcon({
            className: 'bike-trail',
            iconAnchor: [12, 12]
        }),
        'Campground': L.divIcon({
            className: 'campground',
            iconAnchor: [12, 12]
        }),
        'Bar': L.divIcon({
            className: 'bar',
            iconAnchor: [10, 12]
        }),
        'Skull and Crossbones': L.divIcon({
            className: 'skullcross',
            iconAnchor: [12, 12]
        }),
        'Geocache': L.divIcon({
            className: 'geocache',
            iconAnchor: [11, 10]
        }),
        'Geocache Found': L.divIcon({
            className: 'geocache-open',
            iconAnchor: [11, 10]
        }),
        'Medical Facility': L.divIcon({
            className: 'medical',
            iconAnchor: [13, 11]
        }),
        'Contact, Alien': L.divIcon({
            className: 'contact-alien',
            iconAnchor: [12, 12]
        }),
        'Contact, Big Ears': L.divIcon({
            className: 'contact-bigears',
            iconAnchor: [12, 12]
        }),
        'Contact, Female3': L.divIcon({
            className: 'contact-female3',
            iconAnchor: [12, 12]
        }),
        'Contact, Cat': L.divIcon({
            className: 'contact-cat',
            iconAnchor: [12, 12]
        }),
        'Contact, Dog': L.divIcon({
            className: 'contact-dog',
            iconAnchor: [12, 12]
        }),
    };

    var hoverStyle = {
        weight: 10,
        opacity: 0.7,
        color: 'black'
    };
    var defaultStyle = {
        opacity: 0.9,
        color: '#1196DA',
        weight: 7
    };

    const toggleElevationChart = () => {
        const elevationChart = document.getElementById('elevationChart')
		if(elevationChart === null) return;

        elevationChart.toggleAttribute('data-hidden');

        if(elevationChart.hasAttribute('data-hidden')) {
            if (gpxedit.elevationChart.circleIndicator !== null) {
                gpxedit.elevationChart.circleIndicator.remove()
                gpxedit.elevationChart.circleIndicator = null
            }
        } else {
            if (gpxedit.elevationChart.chart) {
                gpxedit.elevationChart.chart.resize();
            }
        }
    }

    const elevationControl =  L.Control.extend({
        options: {
            position: 'topleft'
        },

        onAdd: function (map) {
            const container = L.DomUtil.create('div', 'leaflet-bar leaflet-control');

            container.innerHTML = `
                <a href="#" title="Mein Tool" style="
                    display:flex;
                    align-items:center;
                    justify-content:center;
                    width:30px;
                    height:30px;
                    font-size:18px;
                ">⛰️</a>
            `;

            L.DomEvent.disableClickPropagation(container);

            container.onclick = () => {
                toggleElevationChart();
            };

            return container;
        }
    });

    function endsWith(str, suffix) {
        return str.indexOf(suffix, str.length - suffix.length) !== -1;
    }

	function escapeHtml(text) {
		const map = {
			'&': '&amp;',
			'<': '&lt;',
			'>': '&gt;',
			'"': '&quot;',
			"'": '&#039;',
		}
		return text.replace(/[&<>"']/g, (m) => { return map[m] })
	}

    /** Returns the first element matching the selector (or null) */
    function el<T extends Element = HTMLElement>(selector: string): T | null {
        return document.querySelector<T>(selector);
    }

    /** Returns all elements matching the selector as an array */
    function els<T extends Element = HTMLElement>(selector: string): T[] {
        return Array.from(document.querySelectorAll<T>(selector));
    }

    /** CSS.escape fallback for attribute values used in selectors */
    function escapeSelector(value: string) {
        if (window.CSS && typeof window.CSS.escape === 'function') {
            return window.CSS.escape(value);
        }
        return String(value).replace(/(["\\])/g, '\\$1');
    }

    /** Sets the text content of the first matching element */
    function setText(selector: string, text: string) {
        const element = el(selector);
        if (element) {
            element.textContent = text;
        }
    }

    function fadeIn(element: HTMLElement | null) {
        if (!element) {
            return;
        }
        element.style.transition = 'none';
        element.style.opacity = '0';
        element.style.display = 'block';

        // force a style recalculation so the transition starts from opacity 0
        void element.offsetWidth;

        element.style.transition = 'opacity 400ms';
        element.style.opacity = '1';
    }

    function fadeOut(element: HTMLElement | null, duration = 400) {
        if (!element) {
            return;
        }
        element.style.transition = 'opacity ' + duration + 'ms';
        element.style.opacity = '0';
        setTimeout(() => {
            element.style.display = 'none';
            element.style.transition = '';
            element.style.opacity = '';
        }, duration);
    }

    function load_map() {
        // change meta to send referrer
        // usefull for IGN tiles authentication !
        const referrerMeta = document.querySelector('meta[name=referrer]');
        if (referrerMeta) {
            referrerMeta.setAttribute('content', 'origin');
        }

        var layer = getUrlParameter('layer');
        var default_layer = 'OpenStreetMap';
        if (gpxedit.restoredTileLayer !== null) {
            default_layer = gpxedit.restoredTileLayer;
        }
        else if (typeof layer !== 'undefined') {
            default_layer = decodeURIComponent(layer);
        }

        var osmfr2 = new L.TileLayer('https://{s}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png', {
            minZoom: 0,
            maxZoom: 13,
            attribution: 'Map data &copy; 2013 <a href="http://openstreetmap.org">OpenStreetMap</a> contributors'
        });

        var baseLayers = {};

        // add base layers
        els('#basetileservers li[type=tile]').forEach(function(li) {
            var sname = li.getAttribute('name') || '';
            var surl = li.getAttribute('url') || '';
            var minz = parseInt(li.getAttribute('minzoom') || '0');
            var maxz = parseInt(li.getAttribute('maxzoom') || '0');
            var sattrib = li.getAttribute('attribution') || '';
            var stransparent = (li.getAttribute('transparent') === 'true');
            var sreferrerPolicy = li.getAttribute('referrerPolicy') || '';
            var sopacity: any = li.getAttribute('opacity');
            if (sopacity !== null && sopacity !== '') {
                sopacity = parseFloat(sopacity);
            }
            else {
                sopacity = 1;
            }
            baseLayers[sname] = new L.TileLayer(surl, {minZoom: minz, maxZoom: maxz, attribution: sattrib, opacity: sopacity, transparent: stransparent, referrerPolicy: sreferrerPolicy} as any);
        });
        els('#basetileservers li[type=tilewms]').forEach(function(li) {
            var sname = li.getAttribute('name') || '';
            var surl = li.getAttribute('url') || '';
            var slayers = li.getAttribute('layers') || '';
            var sversion = li.getAttribute('version') || '1.1.1';
            var stransparent = (li.getAttribute('transparent') === 'true');
            var sformat = li.getAttribute('format') || 'image/png';
            var sreferrerPolicy = li.getAttribute('referrerPolicy') || '';
            var sopacity: any = li.getAttribute('opacity');
            if (sopacity !== null && sopacity !== '') {
                sopacity = parseFloat(sopacity);
            }
            else {
                sopacity = 1;
            }
            var sattrib = li.getAttribute('attribution') || '';
            baseLayers[sname] = (L.tileLayer as any).wms(surl, {layers: slayers, version: sversion, transparent: stransparent, opacity: sopacity, format: sformat, attribution: sattrib, referrerPolicy: sreferrerPolicy});
        });
        // add custom layers
        els('#tileserverlist li').forEach(function(li) {
            var sname = li.getAttribute('servername') || '';
            var surl = li.getAttribute('url') || '';
            var sminzoom = li.getAttribute('minzoom') || '1';
            var smaxzoom = li.getAttribute('maxzoom') || '20';
            var sattrib = li.getAttribute('attribution') || '';
            baseLayers[sname] = new L.TileLayer(surl,
                    {minZoom: sminzoom, maxZoom: smaxzoom, attribution: sattrib} as any);
        });
        els('#tilewmsserverlist li').forEach(function(li) {
            var sname = li.getAttribute('servername') || '';
            var surl = li.getAttribute('url') || '';
            var sminzoom = li.getAttribute('minzoom') || '1';
            var smaxzoom = li.getAttribute('maxzoom') || '20';
            var slayers = li.getAttribute('layers') || '';
            var sversion = li.getAttribute('version') || '1.1.1';
            var sformat = li.getAttribute('format') || 'image/png';
            var sattrib = li.getAttribute('attribution') || '';
            baseLayers[sname] = (L.tileLayer as any).wms(surl,
                    {format: sformat, version: sversion, layers: slayers, minZoom: sminzoom, maxZoom: smaxzoom, attribution: sattrib});
        });
        gpxedit.baseLayers = baseLayers;

        var baseOverlays = {};

        // add base overlays
        els('#basetileservers li[type=overlay]').forEach(function(li) {
            var sname = li.getAttribute('name') || '';
            var surl = li.getAttribute('url') || '';
            var minz = parseInt(li.getAttribute('minzoom') || '0');
            var maxz = parseInt(li.getAttribute('maxzoom') || '0');
            var sattrib = li.getAttribute('attribution') || '';
            var stransparent = (li.getAttribute('transparent') === 'true');
            var sreferrerPolicy = li.getAttribute('referrerPolicy') || '';
            var sopacity: any = li.getAttribute('opacity');
            if (sopacity !== null && sopacity !== '') {
                sopacity = parseFloat(sopacity);
            }
            else {
                sopacity = 0.4;
            }
            baseOverlays[sname] = new L.TileLayer(surl, {minZoom: minz, maxZoom: maxz, attribution: sattrib, opacity: sopacity, transparent: stransparent, referrerPolicy: sreferrerPolicy} as any);
        });
        els('#basetileservers li[type=overlaywms]').forEach(function(li) {
            var sname = li.getAttribute('name') || '';
            var surl = li.getAttribute('url') || '';
            var slayers = li.getAttribute('layers') || '';
            var sversion = li.getAttribute('version') || '1.1.1';
            var sreferrerPolicy = li.getAttribute('referrerPolicy') || '';
            var stransparent = (li.getAttribute('transparent') === 'true');
            var sopacity: any = li.getAttribute('opacity');
            if (sopacity !== null && sopacity !== '') {
                sopacity = parseFloat(sopacity);
            }
            else {
                sopacity = 0.4;
            }
            var sformat = li.getAttribute('format') || 'image/png';
            var sattrib = li.getAttribute('attribution') || '';
            baseOverlays[sname] = (L.tileLayer as any).wms(surl, {layers: slayers, version: sversion, transparent: stransparent, opacity: sopacity, format: sformat, attribution: sattrib, referrerPolicy: sreferrerPolicy});
        });
        // add custom overlays
        els('#overlayserverlist li').forEach(function(li) {
            var sname = li.getAttribute('servername') || '';
            var surl = li.getAttribute('url') || '';
            var sminzoom = li.getAttribute('minzoom') || '1';
            var smaxzoom = li.getAttribute('maxzoom') || '20';
            var stransparent = (li.getAttribute('transparent') === 'true');
            var sopacity: any = li.getAttribute('opacity');
            if (sopacity !== null && sopacity !== '') {
                sopacity = parseFloat(sopacity);
            }
            else {
                sopacity = 0.4;
            }
            var sattrib = li.getAttribute('attribution') || '';
            baseOverlays[sname] = new L.TileLayer(surl,
                    {minZoom: sminzoom, maxZoom: smaxzoom, transparent: stransparent, opcacity: sopacity, attribution: sattrib} as any);
        });
        els('#overlaywmsserverlist li').forEach(function(li) {
            var sname = li.getAttribute('servername') || '';
            var surl = li.getAttribute('url') || '';
            var sminzoom = li.getAttribute('minzoom') || '1';
            var smaxzoom = li.getAttribute('maxzoom') || '20';
            var slayers = li.getAttribute('layers') || '';
            var sversion = li.getAttribute('version') || '1.1.1';
            var sformat = li.getAttribute('format') || 'image/png';
            var stransparent = (li.getAttribute('transparent') === 'true');
            var sopacity: any = li.getAttribute('opacity');
            if (sopacity !== null && sopacity !== '') {
                sopacity = parseFloat(sopacity);
            }
            else {
                sopacity = 0.4;
            }
            var sattrib = li.getAttribute('attribution') || '';
            baseOverlays[sname] = (L.tileLayer as any).wms(surl, {layers: slayers, version: sversion, transparent: stransparent, opacity: sopacity, format: sformat, attribution: sattrib, minZoom: sminzoom, maxZoom: smaxzoom});
        });
        gpxedit.overlayLayers = baseOverlays;

        gpxedit.convertDDtoDM = (lat: number | string, lon: number | string) => {
            const helper = (y: number | string, isLon: boolean) => {
                const x = Number(y)
                return [
                    x<0?isLon?'W':'S':isLon?'E':'N',
                    ' ',
                    0|Math.abs(x),
                    '° ',
                    (0|Math.abs(x)%1*60000)/1000
                ].join('');
	        }

	        return helper(lat, false) + ' ' + helper(lon, true);
        };

        gpxedit.map = new L.Map('map', {
            zoomControl: true,
            pmIgnore: false
        } as any);
        gpxedit.map.attributionControl.setPrefix(false);

        initMapContextMenu();

        L.control.scale({metric: true, imperial: true, position: 'topleft'})
        .addTo(gpxedit.map);

        new MousePositionControl({position: "bottomleft"}).addTo(gpxedit.map);

        gpxedit.searchControl = new Geocoder({
            position: 'topleft',
        });
        gpxedit.searchControl?.addTo(gpxedit.map);

        // Single search result: select it immediately so the first Enter press
        // already marks the place
        (gpxedit.searchControl as any).on('finishgeocode', (e) => {
            if (!e || !Array.isArray(e.results) || e.results.length !== 1) {
                return
            }
            const firstResult = document.querySelector<HTMLElement>('.leaflet-control-geocoder-alternatives li')
            firstResult?.click()
        })
        gpxedit.locateControl = new LocateControl({setView: 'always'});
        gpxedit.locateControl?.addTo(gpxedit.map);
        gpxedit.map.addControl(new LinearMeasurement({
            unitSystem: 'metric',
            color: '#FF0080',
        }));
        gpxedit.map.addControl(new elevationControl());
        initSidebar();

        gpxedit.map.setView(new L.LatLng(27, 5), 3);

        gpxedit.minimapControl = new MiniMapControl(osmfr2, { position: 'bottomright' });
        gpxedit.minimapControl.addTo(gpxedit.map);
        gpxedit.minimapControl.toggleDisplay();

        if (! baseLayers.hasOwnProperty(default_layer)) {
            default_layer = 'OpenStreetMap';
        }
        gpxedit.map.addLayer(baseLayers[default_layer]);

        gpxedit.activeLayers = new ActiveLayers(baseLayers, baseOverlays);
        gpxedit.activeLayers.addTo(gpxedit.map);

        //gpxedit.editableLayers = new L.FeatureGroup();
        //gpxedit.map.addLayer(gpxedit.editableLayers);

        var metric, feet, nautic;
        var unit = (el('#unitselect') as HTMLSelectElement).value;
        metric = (unit === 'metric') ? true : false;
        feet = (unit === 'feet') ? true : false;
        nautic = (unit === 'nautic') ? true : false;

        (gpxedit.map as any).pm.setLang("own_translations", {
            tooltips: {
                placeMarker: t('gpxedit', 'Click map to add waypoint'),
            },
            actions: {
                finish: t('gpxedit', 'Finish'),
                cancel: t('gpxedit', 'Cancel'),
                removeLastVertex: t('gpxedit', 'Delete last drawn point'),
            },
            buttonTitles: {
                drawMarkerButton: t('gpxedit', 'Add a waypoint'),
                drawLineButton: t('gpxedit', 'Draw a track'),
                deleteButton: t('gpxedit', 'Delete'),
                editButton: t('gpxedit', 'Edit'),
            }
        }, "en")

        // Draw plugin
        gpxedit.drawLayer = L.featureGroup().addTo(gpxedit.map);
        (gpxedit.map as any).pm.setGlobalOptions({
            layerGroup: gpxedit.drawLayer
        });

        (gpxedit.map as any).pm.addControls({
            position: 'bottomleft',
            drawMarker: true,
            drawPolyline: true,

            editMode: true,
            removalMode: true,

            drawCircle: false, drawText: false, drawRectangle: false,
            drawCircleMarker: false, drawPolygon: false,

            rotateMode: false, dragMode: false, cutMode: false, cutPolygon: false,
        });

        (gpxedit.map as any).pm.Toolbar.changeControlOrder([
            'drawMarker',
            'drawPolyline',
            '',
            'editMode',
            'removalMode'
        ]);

        gpxedit.map.on("pm:create", (opt: any) => {
            onCreated(opt.shape, opt.layer, opt.shape === 'Line' ? getDistanceSummary() : "");
        })
        gpxedit.map.on("pm:remove", (opt: any) => {
            delete gpxedit.layersData[opt.layer.gpxedit_id]
        })

        /** Mouse listener to update distance popup */
        const onMouseMove = (e) => {
            displayDistanceTooltip(e.latlng)
        }
        /** Key listener so we can check if routing should be disabled */
        let ctrlPressed = false;
        const onKeyDown = (e) => {
            if (e.key === 'Control') {
                ctrlPressed = true;
            }
        }
        const onKeyUp = (e) => {
            if (e.key === 'Control') {
                ctrlPressed = false;
            } else {
                // Pressing any other key will also enable routing again
                ctrlPressed = false
            }
        }

        (gpxedit.map as any).pm.Draw.Line._removeLastVertex = function() {
            removeRoutePolyline(this);
        }
        gpxedit.map.on("pm:drawstart", (e: any) => {
            ctrlPressed = false

            e.workingLayer.on("pm:vertexadded", (e: any) => {
                routePolyline(e.workingLayer, ctrlPressed);
            });

            // Reset information
            gpxedit.lastDistanceInformation = {
                distance: 0,
                duration: 0,
                elevationUp: 0,
                elevationDown: 0,
                lastDuration: 0,
                lastPoint: null,
                lastPointInformation: null
            }
            gpxedit.historyDistanceInformation = []
            gpxedit.distanceTooltip = null

            gpxedit.map.on("mousemove", onMouseMove)
            document.addEventListener('keyup', onKeyUp);
            document.addEventListener('keydown', onKeyDown);
        });

        gpxedit.map.on("pm:drawend", (e) => {
            gpxedit.map.off("mousemove", onMouseMove)
            document.removeEventListener('keyup', onKeyUp);
            document.removeEventListener('keydown', onKeyDown);

            if(gpxedit.distanceTooltip) {
                gpxedit.distanceTooltip.remove();
                gpxedit.distanceTooltip = null;
            }
        });

        // load data into popup when it opens
        // this is needed because popup content is created each time we open one
        // so, the content is lost when it's closed
        gpxedit.map.on('popupopen', function(e: any) {
            var id = e.popup._source.gpxedit_id;
            if (id !== undefined && gpxedit.layersData.hasOwnProperty(id)) {
                //var id = parseInt(e.popup.getContent().match(/layerid="(\d+)"/)[1]);
                var okButton = document.querySelector('button.popupOkButton[layerid="' + id + '"]');
                var buttonParent = okButton ? okButton.parentElement : null;
                if (buttonParent === null) return;

                (buttonParent.querySelector('input.layerName') as HTMLInputElement).value = gpxedit.layersData[id].name;
                (buttonParent.querySelector('textarea.layerDesc') as HTMLTextAreaElement).value = gpxedit.layersData[id].description;
                (buttonParent.querySelector('textarea.layerCmt') as HTMLTextAreaElement).value = gpxedit.layersData[id].comment;
                (buttonParent.querySelector('input.layerLinkText') as HTMLInputElement).value = gpxedit.layersData[id].linkText;
                (buttonParent.querySelector('input.layerLinkUrl') as HTMLInputElement).value = gpxedit.layersData[id].linkUrl;
                if (gpxedit.layersData[id].layer.type === 'marker') {
                    const symbolSelect = buttonParent.querySelector('select[role=symbol]') as HTMLSelectElement;
                    if (symbolIcons.hasOwnProperty(gpxedit.layersData[id].symbol)) {
                        symbolSelect.value = gpxedit.layersData[id].symbol;
                    }
                    else if(gpxedit.layersData[id].symbol === '') {
                        symbolSelect.value = '';
                    }
                    else{
                        symbolSelect.value = 'unknown';
                    }
                    symbolSelect.dispatchEvent(new Event('change', { bubbles: true }));
                    var latlng = gpxedit.layersData[id].layer.getLatLng();
                    (buttonParent.querySelector('input.layerLat') as HTMLInputElement).value = latlng.lat.toFixed(6);
                    (buttonParent.querySelector('input.layerLon') as HTMLInputElement).value = latlng.lng.toFixed(6);
                }
            }
        });

        gpxedit.map.on('baselayerchange',saveOptions);

    }

    function showElevationChart(layer) {
        const createCircleMarker = () => {
            if(gpxedit.elevationChart.circleIndicator !== null) {
                return
            }

            gpxedit.elevationChart.circleIndicator = L.circleMarker([0,0], {
                radius: 5,
                fill: true,
                fillColor: 'green',
                fillOpacity: 1,
                color:'green',
            }).addTo(gpxedit.map).setRadius(0);
        }
        createCircleMarker();
        gpxedit.elevationChart.circleIndicator.bringToFront();

        const chartDom = document.getElementById('elevationChart');
        gpxedit.elevationChart.chart = echarts.init(chartDom, "dark");

        const elevationData: L.LatLng[] = layer.getLatLngs()

        let distance = 0
        let up = 0
        let down = 0
        let lastDataPoint: L.LatLng | null = null
        const chartData = elevationData.map(point => {
            if(!(point as any).alt) {
                return null
            }

            if (lastDataPoint) {
                distance += point.distanceTo(lastDataPoint);
                const elevationDiff = (point as any).alt - (lastDataPoint as any).alt
                if (elevationDiff > 0) {
                    up += elevationDiff
                } else {
                    down -= elevationDiff
                }
            }
            lastDataPoint = point

            return {distance: distance, point: point};
        }).filter(p => p !== null);

        const option = {
            title: {
                text: t('gpxedit', 'Elevation') + `↑${up.toFixed(0)} m ↓${down.toFixed(0)} m`
            },
            backgroundColor: 'rgba(0, 16, 26, 0.9)',
            tooltip: {
                trigger: 'axis',
                formatter: function(params: any) {
                    const idx = params[0].dataIndex;
                    const point = chartData[idx] as any;

                    createCircleMarker();
                    gpxedit.elevationChart.circleIndicator.bringToFront();
                    gpxedit.elevationChart.circleIndicator.setLatLng(point.point).setRadius(6);

                    let slope = 0;
                    if(idx>0){
                        const prev = chartData[idx-1] as any;
                        slope = (point.point.alt-prev.point.alt)/(point.distance-prev.distance)*100;
                    }
                    return `${t('gpxedit', 'Distance')}: ${(point.distance / 1000).toFixed(2)} km<br>\
                            ${t('gpxedit', 'Elevation')}: ${point.point.alt.toFixed(1)} m<br>\
                            ${t('gpxedit', 'Slope')}: ${slope.toFixed(1)} %`;
                }
            },
            xAxis: { 
                type: 'value',
                name: t('gpxedit', 'Distance') + ' (km)',
                max: 'dataMax',
                axisLabel: {
                    formatter: function (value) { return (value/1000).toFixed(1) + ' km'; }
                }
            },
            yAxis: { 
                type: 'value',
                name: t('gpxedit', 'Elevation') + ' (m)',
                min: 'dataMin',
                axisLabel: {
                    formatter: function (value) { return value.toFixed(0) + ' m'; }
                },
            },
            series: [{
                data: chartData.map(p => [(p as any).distance, (p as any).point.alt]),
                type: 'line',
                smooth: true
            }]
        };

        gpxedit.elevationChart.chart.setOption(option);
    }

    // called when something is drawn by hand or when a gpx is loaded
    // it generates the popup content and initializes the layer's data
    // it returns the layer in case we want to set the layer's data manually (when loading a gpx)
    function onCreated(type: string, layer: GpxEditLayer, description?: string) {
        var tst = (el('#tooltipstyleselect') as HTMLSelectElement).value;
        var popupTitle;
        var layerType;
        if (type === 'Line' || type === 'Track') {
            popupTitle = t('gpxedit', 'Track');
            layerType = 'track';
            layer.setStyle!(defaultStyle);
        }
        else if (type === 'Route') {
            popupTitle = t('gpxedit', 'Route');
            layerType = 'route';
            layer.setStyle!(defaultStyle);
        }
        else if (type === 'Marker') {
            popupTitle = t('gpxedit', 'Waypoint');
            layerType = 'marker';
        }

        var popupTxt = '<h2 class="popupTitle">' + popupTitle + '</h2><table class="popupdatatable">' +
            '<tr><td>' + t('gpxedit', 'Name') + '</td><td><input class="layerName"></input></td></tr>' +
            '<tr><td>' + t('gpxedit', 'Description') + '</td><td><textarea class="layerDesc"></textarea></td></tr>' +
            '<tr><td>' + t('gpxedit', 'Comment') + '</td><td><textarea class="layerCmt"></textarea></td></tr>';
        popupTxt = popupTxt + '<tr><td>' + t('gpxedit', 'Link text') +
                   '</td><td><input class="layerLinkText"></input></td></tr>';
        popupTxt = popupTxt + '<tr><td>' + t('gpxedit', 'Link URL') +
                   '</td><td><input class="layerLinkUrl"></input></td></tr>';
        if (type === 'Marker') {
            popupTxt = popupTxt + '<tr><td>' + t('gpxedit', 'Lat') +
                       '</td><td><input class="layerLat"></input></td></tr>';
            popupTxt = popupTxt + '<tr><td>' + t('gpxedit', 'Lon') +
                       '</td><td><input class="layerLon"></input></td></tr>';
            popupTxt = popupTxt + '<tr><td>' + t('gpxedit', 'Symbol') +
                       '</td><td><select role="symbol">';
            popupTxt = popupTxt + '<option value="">' +
                       t('gpxedit', 'No symbol') + '</option>';
            popupTxt = popupTxt + '<option value="unknown">' +
                       t('gpxedit', 'Unknown symbol') + '</option>';
            for (var cl in symbolIcons) {
                if (cl !== 'marker') {
                    popupTxt = popupTxt + '<option value="' + cl + '">' +
                               cl + '</option>';
                }
            }
            popupTxt = popupTxt + '</select></td></tr>';
        }
        popupTxt = popupTxt + '</table>';
        popupTxt = popupTxt + '<button class="popupOkButton" layerid="' +
                   gpxedit.id + '">OK</button>';

        layer.bindPopup(popupTxt);
        if (type !== 'Marker') {
            layer.on!('mouseover', function() {
                layer.bringToFront!();
                layer.setStyle!(hoverStyle);
            });
            layer.on!('mouseout', function() {
                layer.setStyle!(defaultStyle);
            });
        }

        if (type === "Line" || type === "Track") {
            layer.on!('click', () => {
                showElevationChart(layer);
            })
        }

        // get properties of the splited line
        if (layer.hasOwnProperty('gpxedit_id')) {
            const sourceId = layer.gpxedit_id as number;
            gpxedit.layersData[gpxedit.id] = {
                name: gpxedit.layersData[sourceId].name,
                description: gpxedit.layersData[sourceId].description,
                comment: gpxedit.layersData[sourceId].comment,
                linkUrl: gpxedit.layersData[sourceId].linkUrl,
                linkText: gpxedit.layersData[sourceId].linkText,
                symbol: gpxedit.layersData[sourceId].symbol,
                time: gpxedit.layersData[sourceId].time,
                layer: layer
            };
            if (gpxedit.layersData[sourceId].name !== '') {
                if (tst === 'p') {
                    layer.bindTooltip!(
                        gpxedit.layersData[sourceId].name,
                        {permanent: true}
                    );
                }
                else{
                    layer.bindTooltip!(
                        gpxedit.layersData[sourceId].name,
                        {sticky: true}
                    );
                }
            }
        }
        else {
            gpxedit.layersData[gpxedit.id] = {
                name: '',
                description: description || '',
                comment: '',
                linkUrl: '',
                linkText: '',
                symbol: '',
                time: '',
                layer: layer
            };
        }
        layer.gpxedit_id = gpxedit.id;
        layer.type = layerType;
        gpxedit.drawLayer.addLayer(layer);
        gpxedit.id++;

        return layer;
    }

    function getUrlParameter(sParam)
    {
        var sPageURL = window.location.search.substring(1);
        var sURLVariables = sPageURL.split('&');
        for (var i = 0; i < sURLVariables.length; i++) {
            var sParameterName = sURLVariables[i].split('=');
            if (sParameterName[0] === sParam) {
                return decodeURIComponent(sParameterName[1]);
            }
        }
    }

    // generate gpx text from current map elements
    function generateGpx() {
        var lat, lng, alt, time, i, ia;
        var gpxText = '<?xml version="1.0" encoding="UTF-8" standalone="no" ?>\n';
        var now = new Date();
        var now_utc_str = now.getUTCFullYear() + '-' +
                          ("0" + now.getUTCMonth()).slice(-2) + '-' +
                          ("0" + now.getUTCDate()).slice(-2) + 'T' +
                          ("0" + now.getUTCHours()).slice(-2) + ':' +
                          ("0" + now.getUTCMinutes()).slice(-2) + ':' +
                          ("0" + now.getUTCSeconds()).slice(-2) + 'Z';
        gpxText = gpxText + '<gpx xmlns="http://www.topografix.com/GPX/1/1"' +
           ' xmlns:gpxx="http://www.garmin.com/xmlschemas/GpxExtensions/v3"' +
           ' xmlns:wptx1="http://www.garmin.com/xmlschemas/WaypointExtension/v1"' +
           ' xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1"' +
           ' creator="GpxEdit Owncloud/Nextcloud app ' +
           (el('#versionnumber') as HTMLElement).textContent!.replace(/\s+/g,'') + '" version="1.1"' +
           ' xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"' +
           ' xsi:schemaLocation="http://www.topografix.com/GPX/1/1' +
           ' http://www.topografix.com/GPX/1/1/gpx.xsd' +
           ' http://www.garmin.com/xmlschemas/GpxExtensions/v3' +
           ' http://www8.garmin.com/xmlschemas/GpxExtensionsv3.xsd' +
           ' http://www.garmin.com/xmlschemas/WaypointExtension/v1' +
           ' http://www8.garmin.com/xmlschemas/WaypointExtensionv1.xsd' +
           ' http://www.garmin.com/xmlschemas/TrackPointExtension/v1' +
           ' http://www.garmin.com/xmlschemas/TrackPointExtensionv1.xsd">\n';
        gpxText = gpxText + '<metadata>\n <time>' + now_utc_str + '</time>\n';
        var trackName = (el('#tracknameinput') as HTMLInputElement).value;
        if (trackName) {
            gpxText = gpxText + ' <name>' + escapeHtml(trackName) + '</name>\n';
        }
        var fileDesc = (el('#desctext') as HTMLTextAreaElement).value;
        if (fileDesc) {
            gpxText = gpxText + ' <desc>' + escapeHtml(fileDesc) + '</desc>\n';
        }
        var linkurl = (el('#linkurlinput') as HTMLInputElement).value;
        if (linkurl) {
            gpxText = gpxText + ' <link href="' + linkurl + '">\n';

            var linktext = (el('#linktextinput') as HTMLInputElement).value;
            if (linktext) {
                gpxText = gpxText + '  <text>' + escapeHtml(linktext) + '</text>\n';
            }
            gpxText = gpxText + ' </link>\n';
        }
        gpxText = gpxText + '</metadata>\n';

        var layerArray: GpxEditLayer[] = [];
        gpxedit.drawLayer.eachLayer(function(layer) {
            layerArray.push(layer as GpxEditLayer);
        });
        // sort
        var sortedLayerArray = layerArray.sort(function (layer1, layer2) {
            var res;
            var id1 = layer1.gpxedit_id as number;
            var id2 = layer2.gpxedit_id as number;
            var name1 = gpxedit.layersData[id1].name;
            var name2 = gpxedit.layersData[id2].name;
            var numname1 = parseInt(name1);
            var numname2 = parseInt(name2);

            // special cases : at least one of them does not begin by a number
            // number is always inferior than string
            if (isNaN(numname1) && !isNaN(numname2)) {
                res = 1;
            }
            else if (!isNaN(numname1) && isNaN(numname2)) {
                res = -1;
            }
            // if both are not begining with a number : compare strings
            else if (isNaN(numname1) && isNaN(numname2)) {
                if (name1 < name2) {
                    res = -1;
                }
                else if (name1 === name2) {
                    res = 0;
                }
                else {
                    res = 1;
                }
            }
            // normal case : both begin with a number
            else{
                if (numname1 < numname2) {
                    res = -1;
                }
                // if numbers are identical : compare strings
                else if(numname1 === numname2) {
                    if (name1 < name2) {
                        res = -1;
                    }
                    else if (name1 === name2) {
                        res = 0;
                    }
                    else {
                        res = 1;
                    }
                }
                else{
                    res = 1;
                }
            }
            return res;
        });

        for (ia = 0; ia < sortedLayerArray.length; ia++){
            var layer = sortedLayerArray[ia];
            var id = layer.gpxedit_id as number;
            var name = gpxedit.layersData[id].name;
            var comment = gpxedit.layersData[id].comment;
            var linkText = gpxedit.layersData[id].linkText;
            var linkUrl = gpxedit.layersData[id].linkUrl;
            var description = gpxedit.layersData[id].description;
            var time = gpxedit.layersData[id].time;
            if (layer.type === 'marker') {
                var symbol = gpxedit.layersData[id].symbol;
                lat = layer._latlng!.lat;
                lng = layer._latlng!.lng;
                alt = layer._latlng!.alt;
                gpxText = gpxText + ' <wpt lat="' + lat + '" lon="' + lng + '">\n';
                if (name) {
                    gpxText = gpxText + '  <name>' + escapeHtml(name) + '</name>\n';
                }
                else{
                    gpxText = gpxText + '  <name></name>\n';
                }
                if (alt !== undefined) {
                    gpxText = gpxText + '  <ele>' + alt + '</ele>\n';
                }
                if (linkText && linkUrl) {
                    gpxText = gpxText + '  <link href="' + escapeHtml(linkUrl) + '"><text>' + escapeHtml(linkText) + '</text></link>\n';
                }
                if (comment) {
                    gpxText = gpxText + '  <cmt>' + escapeHtml(comment) + '</cmt>\n';
                }
                if (symbol) {
                    gpxText = gpxText + '  <sym>' + symbol + '</sym>\n';
                }
                if (description) {
                    gpxText = gpxText + '  <desc>' + escapeHtml(description) + '</desc>\n';
                }
                if (time) {
                    gpxText = gpxText + '  <time>' + time + '</time>\n';
                }
                gpxText = gpxText + ' </wpt>\n';
            }
            else if(!layer.type || layer.type === 'track') {
                gpxText = gpxText + ' <trk>\n';
                if (name) {
                    gpxText = gpxText + '  <name>' + escapeHtml(name) + '</name>\n';
                }
                else{
                    gpxText = gpxText + '  <name></name>\n';
                }
                if (comment) {
                    gpxText = gpxText + '  <cmt>' + escapeHtml(comment) + '</cmt>\n';
                }
                if (linkText && linkUrl) {
                    gpxText = gpxText + '  <link href="' + escapeHtml(linkUrl) + '"><text>' + escapeHtml(linkText) + '</text></link>\n';
                }
                if (description) {
                    gpxText = gpxText + '  <desc>' + escapeHtml(description) + '</desc>\n';
                }
                gpxText = gpxText + '  <trkseg>\n';
                for (i = 0; i < layer._latlngs!.length; i++) {
                    lat = layer._latlngs![i].lat;
                    lng = layer._latlngs![i].lng;
                    alt = layer._latlngs![i].alt;
                    time = layer._latlngs![i].time;
                    gpxText = gpxText + '   <trkpt lat="' + lat + '" lon="' + lng + '">\n';
                    if (time) {
                        gpxText = gpxText + '    <time>' + time + '</time>\n';
                    }
                    if (alt !== undefined) {
                        gpxText = gpxText + '    <ele>' + alt + '</ele>\n';
                    }
                    gpxText = gpxText + '   </trkpt>\n';
                }
                gpxText = gpxText + '  </trkseg>\n </trk>\n';
            }
            else if(layer.type === 'route') {
                gpxText = gpxText + ' <rte>\n';
                if (name) {
                    gpxText = gpxText + '  <name>' + escapeHtml(name) + '</name>\n';
                }
                else{
                    gpxText = gpxText + '  <name></name>\n';
                }
                if (comment) {
                    gpxText = gpxText + '  <cmt>' + escapeHtml(comment) + '</cmt>\n';
                }
                if (linkText && linkUrl) {
                    gpxText = gpxText + '  <link href="' + escapeHtml(linkUrl) + '"><text>' + escapeHtml(linkText) + '</text></link>\n';
                }
                if (description) {
                    gpxText = gpxText + '  <desc>' + escapeHtml(description) + '</desc>\n';
                }
                for (i = 0; i < layer._latlngs!.length; i++) {
                    lat = layer._latlngs![i].lat;
                    lng = layer._latlngs![i].lng;
                    alt = layer._latlngs![i].alt;
                    time = layer._latlngs![i].time;
                    gpxText = gpxText + '  <rtept lat="' + lat + '" lon="' + lng + '">\n';
                    if (time !== undefined) {
                        gpxText = gpxText + '   <time>' + time + '</time>\n';
                    }
                    if (alt !== undefined) {
                        gpxText = gpxText + '   <ele>' + alt + '</ele>\n';
                    }
                    gpxText = gpxText + '  </rtept>\n';
                }
                gpxText = gpxText + ' </rte>\n';
            }
        }
        gpxText = gpxText + ' <extensions/>\n</gpx>';
        return gpxText;
    }

    // adds a marker and initialize its data
    function drawMarker(latlng: any, name: string, desc: string, cmt: string, sym: string, time: string, linkText: string, linkUrl: string) {
        var wst = (el('#markerstyleselect') as HTMLSelectElement).value;
        var tst = (el('#tooltipstyleselect') as HTMLSelectElement).value;
        var symboo = (el('#symboloverwrite') as HTMLInputElement).checked;
        var m = L.marker(latlng);
        if (symboo && sym !== '' && symbolIcons.hasOwnProperty(sym)) {
            m.setIcon(symbolIcons[sym]);
        }
        else if(symboo && sym !== '') {
            m.setIcon(L.divIcon({
                className: 'unknown',
                iconAnchor: [12, 12]
            }));
        }
        else{
            m.setIcon(symbolIcons[wst]);
        }
        var layer = onCreated('Marker', m as unknown as GpxEditLayer);
        if (name !== '') {
            if (tst === 'p') {
                m.bindTooltip(name, {permanent: true});
            }
            else{
                m.bindTooltip(name, {sticky: true});
            }
        }
        const layerId = layer.gpxedit_id as number;
        gpxedit.layersData[layerId].name = name;
        gpxedit.layersData[layerId].comment = cmt;
        gpxedit.layersData[layerId].linkText = linkText;
        gpxedit.layersData[layerId].linkUrl = linkUrl;
        gpxedit.layersData[layerId].description = desc;
        gpxedit.layersData[layerId].symbol = sym;
        gpxedit.layersData[layerId].time = time;
    }

    // adds a polyline and initialize its data
    function drawLine(latlngs: any[], name: string, desc: string, cmt: string, gpxtype: string, times: string[], linkText: string, linkUrl: string) {
        var wst = (el('#markerstyleselect') as HTMLSelectElement).value;
        var tst = (el('#tooltipstyleselect') as HTMLSelectElement).value;
        var p = L.polyline(latlngs);
        const pLatLngs = (p as any)._latlngs;
        if (times.length === pLatLngs.length) {
            for (var i=0; i<times.length; i++) {
                if (times[i]) {
                    pLatLngs[i].time = times[i];
                }
            }
        }
        var layer = onCreated(gpxtype, p as unknown as GpxEditLayer);
        if (name !== '') {
            if (tst === 'p') {
                p.bindTooltip(name, {permanent: true});
            }
            else{
                p.bindTooltip(name, {sticky: true});
            }
        }
        const layerId = layer.gpxedit_id as number;
        gpxedit.layersData[layerId].name = name;
        gpxedit.layersData[layerId].comment = cmt;
        gpxedit.layersData[layerId].linkText = linkText;
        gpxedit.layersData[layerId].linkUrl = linkUrl;
        gpxedit.layersData[layerId].description = desc;
    }

    // parse gpx xml text to draw it on the map
    function parseGpx(xml) {
        var parser = new DOMParser();
        var parseddom = parser.parseFromString(xml, 'application/xml');
        var parserError = parseddom.querySelector('parsererror');
        if (parserError !== null) {
            throw new Error('Invalid GPX file: ' + parserError.textContent);
        }

        // returns the first child element matching the tag name in the XML namespace of the root
        var firstChild = function(parent: Element, tagName: string): Element | null {
            for (var i = 0; i < parent.children.length; i++) {
                if (parent.children[i].localName === tagName) {
                    return parent.children[i];
                }
            }
            return null;
        };
        // returns all children elements matching the tag name in the XML namespace of the root
        var childElements = function(parent: Element, tagName: string): Element[] {
            return Array.from(parent.children).filter(function(child) {
                return child.localName === tagName;
            });
        };
        // returns all descendant elements matching the tag name
        var descendantElements = function(parent: Element, tagName: string): Element[] {
            return Array.from(parent.getElementsByTagNameNS('*', tagName));
        };
        var childText = function(parent: Element, tagName?: string): string {
            var child = tagName ? firstChild(parent, tagName) : parent;
            if (child === null) {
                return '';
            }
            return (child.textContent || '').trim();
        };
        var linkInfo = function(parent: Element) {
            var link = firstChild(parent, 'link');
            if (link === null) {
                return { url: '', text: '' };
            }
            var textElement = firstChild(link, 'text');
            return {
                url: link.getAttribute('href') || '',
                text: textElement ? (textElement.textContent || '').trim() : ''
            };
        };

        var gpxElement = parseddom.documentElement;

        var metadata = firstChild(gpxElement, 'metadata');
        if (metadata !== null) {
            (el('#tracknameinput') as HTMLInputElement).value = childText(metadata, 'name');
            (el('#desctext') as HTMLTextAreaElement).value = childText(metadata, 'desc');
            var metadataLink = linkInfo(metadata);
            (el('#linktextinput') as HTMLInputElement).value = metadataLink.text;
            (el('#linkurlinput') as HTMLInputElement).value = metadataLink.url;
        }

        descendantElements(gpxElement, 'wpt').forEach(function(wpt) {
            var lat = wpt.getAttribute('lat') || '';
            var lon = wpt.getAttribute('lon') || '';
            var name = childText(wpt, 'name');
            var cmt = childText(wpt, 'cmt');
            var desc = childText(wpt, 'desc');
            var sym = childText(wpt, 'sym');
            var ele = childText(wpt, 'ele');
            var time = childText(wpt, 'time');
            var link = linkInfo(wpt);
            if (ele !== '') {
                drawMarker([lat, lon, ele], name, desc, cmt, sym, time, link.text, link.url);
            }
            else{
                drawMarker([lat, lon], name, desc, cmt, sym, time, link.text, link.url);
            }
        });
        descendantElements(gpxElement, 'trk').forEach(function(trk) {
            var latlngs: any[] = [];
            var name = childText(trk, 'name');
            var cmt = childText(trk, 'cmt');
            var desc = childText(trk, 'desc');
            var link = linkInfo(trk);
            var times: string[] = [];
            descendantElements(trk, 'trkseg').forEach(function(trkseg) {
                descendantElements(trkseg, 'trkpt').forEach(function(trkpt) {
                    var lat = trkpt.getAttribute('lat') || '';
                    var lon = trkpt.getAttribute('lon') || '';
                    var ele = childText(trkpt, 'ele');
                    var time = childText(trkpt, 'time');
                    times.push(time);
                    if (ele !== '') {
                        latlngs.push([lat, lon, ele]);
                    }
                    else{
                        latlngs.push([lat, lon]);
                    }
                });
            });
            drawLine(latlngs, name, desc, cmt, 'Track', times, link.text, link.url);
        });
        descendantElements(gpxElement, 'rte').forEach(function(rte) {
            var latlngs: any[] = [];
            var name = childText(rte, 'name');
            var cmt = childText(rte, 'cmt');
            var desc = childText(rte, 'desc');
            var link = linkInfo(rte);
            var times: string[] = [];
            childElements(rte, 'rtept').forEach(function(rtept) {
                var lat = rtept.getAttribute('lat') || '';
                var lon = rtept.getAttribute('lon') || '';
                var ele = childText(rtept, 'ele');
                var time = childText(rtept, 'time');
                times.push(time);
                if (ele !== '') {
                    latlngs.push([lat, lon, ele]);
                }
                else{
                    latlngs.push([lat, lon]);
                }
            });
            drawLine(latlngs, name, desc, cmt, 'Route', times, link.text, link.url);
        });
    }

    // remove layers from map and delete all layers data
    function clear() {
        var i;
        var layersToRemove: GpxEditLayer[] = [];

        gpxedit.drawLayer.eachLayer(function (layer) {
              (layer as GpxEditLayer).unbindTooltip!();
              delete gpxedit.layersData[(layer as GpxEditLayer).gpxedit_id as number];
              layersToRemove.push(layer as GpxEditLayer);
        });

        for(i = 0; i < layersToRemove.length; i++) {
            gpxedit.drawLayer.removeLayer(layersToRemove[i]);
        }
    }

    /*
     * get key events
     */
    function checkKey(e) {
        // Disable input handling for text fields to avoid conflicts with shortcuts
        if (e.target instanceof Element && e.target.matches('input, textarea')) {
            return;
        }

        switch(e.key.toLowerCase()) {
            case 'e': // Elevation
                toggleElevationChart()
                break
            case 'm': // Map
                gpxedit.minimapControl.toggleDisplay()
                break
            case 's': // Satellit: toggle between map and satellite
                const satelliteMap = "Google Maps Sattellite"
                const lastMainMapKey = "gpxedit_preferred_map"

                let switchTo = ""

                const active = gpxedit.activeLayers!.getActiveBaseLayer()
                if (active.name === satelliteMap) {
                    let fromStorage = window.localStorage.getItem(lastMainMapKey)
                    if (fromStorage) {
                        switchTo = fromStorage
                    }
                } else {
                    window.localStorage.setItem(lastMainMapKey, active.name);
                    switchTo = satelliteMap
                }

                // Validate that the layer is available
                if (gpxedit.baseLayers[switchTo] === undefined) {
                    switchTo = "OpenStreetMap"
                }

                // Make sure the zoom level matches the max zoom level of the new layer to avoid blank maps
                const newLayerMaxZoom = (gpxedit.baseLayers[switchTo] as any).options.maxZoom || 19
                if (gpxedit.map.getZoom() > newLayerMaxZoom) {
                    gpxedit.map.setZoom(newLayerMaxZoom)

                    setTimeout(() => {
                        toggleBaseLayerByName(switchTo)
                    }, 400)
                } else {
                    toggleBaseLayerByName(switchTo)
                }

                break
            case 'escape': // Abort current action
                (gpxedit.map as any).pm.Draw.disable();
                break
            case "<":
            case "\\":
                toggleSidebar()
                break
            case "delete":
                if (gpxedit.hovermiddlemarker) {
                    gpxedit.hovermiddlemarker.fire('cut', gpxedit.hovermiddlemarker);
                }
                break
            default:
                return
        }

        e.preventDefault()
    }

    /**
     * Wires the tab list so that
     * clicking a tab opens its pane (and clicking the active tab closes the
     * sidebar), and adjusts the map controls when the sidebar is collapsed.
     */
    function initSidebar() {
        const sidebar = el('#sidebar') as HTMLElement | null;
        if (!sidebar) {
            console.warn('Sidebar element not found')
            return
        }

        const tabs = sidebar.querySelectorAll<HTMLElement>('.sidebar-tabs > li')
        tabs.forEach(tab => {
            const link = tab.querySelector<HTMLAnchorElement>('a')
            if (!link) {
                return
            }
            link.addEventListener('click', (e) => {
                e.preventDefault()
                const paneId = (link.getAttribute('href') || '').slice(1)
                if (tab.classList.contains('active')) {
                    closeSidebar()
                } else {
                    openSidebar(paneId)
                }
            })
        })
    }

    /** Shows the given sidebar pane and expands the sidebar */
    function openSidebar(paneId: string) {
        const sidebar = el('#sidebar') as HTMLElement | null;
        if (!sidebar) {
            return
        }
        sidebar.querySelectorAll<HTMLElement>('.sidebar-pane').forEach(pane => {
            pane.classList.toggle('active', pane.id === paneId)
        })
        sidebar.querySelectorAll<HTMLElement>('.sidebar-tabs > li').forEach(tab => {
            const link = tab.querySelector('a')
            tab.classList.toggle('active', (link?.getAttribute('href') || '') === '#' + paneId)
        })
        sidebar.classList.remove('collapsed')
    }

    /** Collapses the sidebar and hides the active tab */
    function closeSidebar() {
        const sidebar = el('#sidebar') as HTMLElement | null;
        if (!sidebar) {
            return
        }
        sidebar.querySelectorAll<HTMLElement>('.sidebar-tabs > li').forEach(tab => {
            tab.classList.remove('active')
        })
        sidebar.classList.add('collapsed')
    }

    /** Toggles the collapsed state and lets the map recompute its size */
    function toggleSidebar() {
        const sidebar = el('#sidebar') as HTMLElement | null;
        if (!sidebar) {
            return
        }
        if (sidebar.classList.contains('collapsed')) {
            const firstTab = sidebar.querySelector<HTMLAnchorElement>('.sidebar-tabs > li > a')
            const paneId = (firstTab?.getAttribute('href') || '').slice(1)
            openSidebar(paneId)
        } else {
            closeSidebar()
        }
        gpxedit.map.invalidateSize()
    }

    /** Width the map content should keep free for the sidebar */
    function getSidebarWidth(): number {
        const sidebar = el('#sidebar') as HTMLElement | null;
        if (!sidebar) {
            return 0
        }
        return parseInt(window.getComputedStyle(sidebar).width) || 0
    }

    /**
     * Replaces the former leaflet-contextmenu plugin: shows a small context
     * menu with coordinate and Google Maps actions on right click.
     */
    function initMapContextMenu() {
        const map = gpxedit.map
        if (!map) {
            return
        }

        const entries: { text: string, callback: (e: any) => void }[] = [
            {
                text: 'Show coordinates',
                callback: (e: any) => {
                    const position = e.latlng as L.LatLng
                    alert([(0|position.lat*1000000)/1000000, ' ', (0|position.lng*1000000)/1000000, "\n\n", gpxedit.convertDDtoDM(position.lat, position.lng)].join(''));
                }
            },
            {
                text: 'Open Google Maps',
                callback: (e: any) => {
                    const position = e.latlng as L.LatLng
                    const baseURL = "https://www.google.com/maps/search/?api=1&query="
                    window.open(baseURL + position.lat + ',' + position.lng, '_blank');
                }
            }
        ]

        let menu: HTMLElement | null = null

        const closeMenu = () => {
            if (menu) {
                menu.remove()
                menu = null
                document.removeEventListener('mousedown', onDocumentMouseDown, true)
                document.removeEventListener('keydown', onDocumentKeyDown, true)
            }
        }

        const onDocumentMouseDown = (e: MouseEvent) => {
            if (menu && e.target instanceof Node && !menu.contains(e.target)) {
                closeMenu()
            }
        }

        const onDocumentKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                closeMenu()
            }
        }

        const openMenu = (e: L.LeafletMouseEvent) => {
            closeMenu()

            const container = document.createElement('div')
            container.className = 'gpxedit-contextmenu'
            Object.assign(container.style, {
                position: 'absolute',
                zIndex: '10000',
                background: 'var(--color-main-background)',
                color: 'var(--color-main-text)',
                border: '1px solid var(--color-border)',
                borderRadius: '4px',
                boxShadow: '0 1px 5px rgba(0, 0, 0, 0.4)',
                padding: '4px 0',
                fontSize: '14px',
                minWidth: '160px',
            })

            entries.forEach(entry => {
                const item = document.createElement('div')
                item.textContent = entry.text
                Object.assign(item.style, {
                    padding: '6px 12px',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                })
                item.addEventListener('mouseenter', () => {
                    item.style.background = 'var(--color-background-hover)'
                })
                item.addEventListener('mouseleave', () => {
                    item.style.background = ''
                })
                item.addEventListener('click', () => {
                    closeMenu()
                    entry.callback(e)
                })
                container.appendChild(item)
            })

            map.getContainer().appendChild(container)
            const containerPoint = map.mouseEventToContainerPoint(e.originalEvent as MouseEvent)
            container.style.left = containerPoint.x + 'px'
            container.style.top = containerPoint.y + 'px'
            menu = container

            // close on first interaction outside of the menu
            document.addEventListener('mousedown', onDocumentMouseDown, true)
            document.addEventListener('keydown', onDocumentKeyDown, true)
        }

        map.on('contextmenu', (e: L.LeafletMouseEvent) => {
            L.DomEvent.preventDefault(e.originalEvent)
            openMenu(e)
        })
    }

    /** Toggles the base layer by name */
    function toggleBaseLayerByName(name: string) {
        const baseLayerContainer = document.querySelector('.leaflet-control-layers-base');
        
        if (!baseLayerContainer) {
            console.warn("Leaflet Layer-Control not found")
            return
        }

        const spans = baseLayerContainer.querySelectorAll('span')
        
        let found = false
        spans.forEach(span => {
            if ((span.textContent || '').trim() === name.trim()) {
                const parent = span.closest('span') ? span.parentElement : null
                const input = parent ? parent.querySelector('input') : null

                if (input) {
                    input.click()
                    found = true
                }
            }
        });

        if (!found) console.log("Layer '" + name + "' was not found.")
    }

    function showSaveFailAnimation(path: string, message: string) {
        var failed = el('#failed') as HTMLElement;
        (failed.querySelector('#content') as HTMLElement).innerHTML =
            escapeHtml(t('gpxedit', 'Failed to save file') + ' ' + path) + '<br/>' +
            escapeHtml(message);
        fadeIn(failed);
        setTimeout(hideFailedAnimation, 4000);
    }

    function showFailAnimation(message: string) {
        var failed = el('#failed') as HTMLElement;
        (failed.querySelector('#content') as HTMLElement).textContent = message;
        fadeIn(failed);
        setTimeout(hideFailedAnimation, 4000);
    }

    function hideFailedAnimation() {
        fadeOut(el('#failed'));
    }

    function showSaveSuccessAnimation(path: string) {
        var saved = el('#saved') as HTMLElement;
        (saved.querySelector('#content') as HTMLElement).innerHTML =
            escapeHtml(t('gpxedit', 'File successfully saved as')) + '<br/>' + escapeHtml(path);
        fadeIn(saved);
        setTimeout(hideSaveSuccessAnimation, 4000);
    }

    function hideSaveSuccessAnimation() {
        fadeOut(el('#saved'));
    }

    function showLoadingAnimation() {
        (el('#loading') as HTMLElement).style.display = 'block';
    }

    function hideLoadingAnimation() {
        (el('#loading') as HTMLElement).style.display = 'none';
    }

    function showExportingAnimation() {
        (el('#exporting') as HTMLElement).style.display = 'block';
    }

    function hideExportingAnimation() {
        (el('#exporting') as HTMLElement).style.display = 'none';
    }

    function showSavingAnimation() {
        (el('#saving') as HTMLElement).style.display = 'block';
    }

    function hideSavingAnimation() {
        (el('#saving') as HTMLElement).style.display = 'none';
    }

    function loadFolderAction(folder: string) {
        loadFolder(folder);
        // set save name
        var spl = folder.split('/');
        var basename = spl[spl.length - 1];
        (el('input#saveName') as HTMLInputElement).value = basename;
    }

    /**
     * POST a form encoded request and resolve with the parsed JSON response
     */
    function postForm(url: string, data: Record<string, any>, onDownloadProgress: ((evt: any) => void) | null = null) {
        return axios.post(url, new URLSearchParams(data).toString(), {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            },
            onDownloadProgress: onDownloadProgress || undefined,
        }).then(response => response.data)
    }

    function pickPath(
        title: string,
        mimeType: string | null = null,
        directoriesAllowed = false
    ): Promise<INode | null> {
        return new Promise((resolve) => {
            const picker = getFilePickerBuilder(title)
                .setMultiSelect(false)
                .allowDirectories(directoriesAllowed)
                .setNoMenu(true)
                .addButton({
                    label: 'Choose',
                    variant: 'primary',
                    callback: (nodes: INode[]) => {
                        resolve(nodes[0] ?? null)
                    },
                })

            if (mimeType !== null) {
                picker.setMimeTypeFilter([mimeType])
            }

            picker.build().pick()
        })
    }

    /**
     * Replaces the legacy OC.dialogs.alert with a Nextcloud toast notification
     */
    function showAlert(message: string, title?: string) {
        showError(title ? title + ': ' + message : message)
    }

    function loadFolder(folder: string) {
        var type = (el('select#loadtypeselect') as HTMLSelectElement).value;
        var req = {
            path: folder,
            type: type
        };
        var url = generateUrl('/apps/gpxedit/getfoldergpxs');
        (el('#loadingpc') as HTMLElement).textContent = '0';
        showLoadingAnimation();
        postForm(url, req, function(evt: any) {
            if (evt.total) {
                var percentComplete = evt.loaded / evt.total * 100;
                (el('#loadingpc') as HTMLElement).textContent = String(parseInt(String(percentComplete)));
            }
        }).then(function (response: any) {
            var i;
            if ((el('#clearbeforeload') as HTMLInputElement).checked) {
                clear();
            }
            if (response.gpxs.length === 0) {
                showAlert('The folder does not exist or does not contain any compatible file',
                          'Load folder error');
            }
            else {
                for (i = 0; i < response.gpxs.length; i++) {
                    parseGpx(response.gpxs[i]);
                }
                try {
                    var bounds = gpxedit.drawLayer.getBounds();
                    gpxedit.map.fitBounds(
                        bounds,
                        {
                            animate: true,
                            paddingTopLeft: [getSidebarWidth(), 0]
                        }
                    );
                }
                catch (err) {
                    console.log('Impossible to fit to bounds \n'+err);
                }
                document.title = 'GpxEdit - ' + folder;
                window.history.pushState({'html': '', 'pageTitle': ''},'', '?dir='+encodeURIComponent(folder));
            }
            hideLoadingAnimation();
        }).catch(function (err){
            if (axios.isCancel(err)) {
                return;
            }
            showAlert('Failed to communicate with the server', 'Load folder error');
            hideLoadingAnimation();
        });
    }

    function loadAction(file: INode) {
        const allowedExtensions = [".gpx", ".kml", ".jpg", ".csv"]

        if (allowedExtensions.indexOf(file.extension?.toLowerCase() ?? "") == -1) {
            showAlert(
                t('gpxedit', 'Impossible to load this file.') +
                t('gpxedit', 'Supported formats are gpx, kml, csv (unicsv) and jpg.'),
                t('gpxedit', 'Load error')
            );
            return;
        }

        loadFile(file.path);

        // Set save name
        (el('input#saveName') as HTMLInputElement).value = file.basename.replace(/\.[^/.]+$/, '') + ".gpx"
    }

    function loadFile(filePath: string) {
        var req = {
            path: filePath
        };

        var url = generateUrl('/apps/gpxedit/getgpx');
        (el('#loadingpc') as HTMLElement).textContent = '0';
        showLoadingAnimation();
        postForm(url, req, function(evt: any) {
            if (evt.total) {
                var percentComplete = evt.loaded / evt.total * 100;
                (el('#loadingpc') as HTMLElement).textContent = String(parseInt(String(percentComplete)));
            }
        }).then(function (response: any) {
            if ((el('#clearbeforeload') as HTMLInputElement).checked) {
                clear();
            }
            if (response.gpx === '') {
                showAlert('The file does not exist or it is not supported',
                          'Load error');
            }
            else {
                parseGpx(response.gpx);
                try {
                    var bounds = gpxedit.drawLayer.getBounds();
                    gpxedit.map.fitBounds(
                        bounds,
                        {
                            animate: true,
                            paddingTopLeft: [getSidebarWidth(), 0]
                        }
                    );
                }
                catch (err) {
                    console.log('Impossible to fit to bounds \n'+err);
                }
                document.title = 'GpxEdit - ' + filePath;
                window.history.pushState({'html': '', 'pageTitle': ''},'', '?file='+encodeURIComponent(filePath));
            }
            hideLoadingAnimation();
        }).catch(function (err){
            if (axios.isCancel(err)) {
                return;
            }
            showAlert('Failed to communicate with the server', 'Load error');
            hideLoadingAnimation();
        });
    }

    function deleteTileServer(li, type) {
        var sname = li.getAttribute('servername');
        var req = {
            servername: sname,
            type: type
        };
        var url = generateUrl('/apps/gpxedit/deleteTileServer');
        postForm(url, req).then(function (response) {
            if (response.done) {
                if (li.style.display === 'none') {
                    li.remove();
                } else {
                    li.style.transition = 'opacity 600ms';
                    li.style.opacity = '0';
                    setTimeout(function() {
                        li.remove();
                    }, 600);
                }
                if (type === 'tile') {
                    var activeLayerName = gpxedit.activeLayers!.getActiveBaseLayer().name;
                    // if we delete the active layer, first select another
                    if (activeLayerName === sname) {
                        var firstSelector = el('input.leaflet-control-layers-selector');
                        if (firstSelector) {
                            firstSelector.click();
                        }
                    }
                    gpxedit.activeLayers!.removeLayer(gpxedit.baseLayers[sname]);
                    delete gpxedit.baseLayers[sname];
                }
                else {
                    gpxedit.activeLayers!.removeLayer(gpxedit.overlayLayers[sname]);
                    delete gpxedit.overlayLayers[sname];
                }
                showSuccess(t('gpxedit', 'Tile server "{ts}" has been deleted', {ts: sname}));
            }
            else{
                showError(t('gpxedit', 'Failed to delete tile server "{ts}"', {ts: sname}));
            }
        }).catch(function() {
            showError(t('gpxedit', 'Failed to delete tile server "{ts}"', {ts: sname}));
        });
    }

    function addTileServer(type: string) {
        var sname = (el('#'+type+'servername') as HTMLInputElement).value;
        var surl = (el('#'+type+'serverurl') as HTMLInputElement).value;
        var sminzoom = (el('#'+type+'minzoom') as HTMLInputElement).value;
        var smaxzoom = (el('#'+type+'maxzoom') as HTMLInputElement).value;
        var stransparent = (el('#'+type+'transparent') as HTMLInputElement).checked;
        var sopacity = (el('#'+type+'opacity') as HTMLInputElement).value || '';
        var sformat = (el('#'+type+'format') as HTMLInputElement).value || '';
        var sversion = (el('#'+type+'version') as HTMLInputElement).value || '';
        var slayers = (el('#'+type+'layers') as HTMLInputElement).value || '';
        if (sname === '' || surl === '') {
            showAlert(t('gpxedit', 'Server name or server url should not be empty'),
                      t('gpxedit', 'Impossible to add tile server'));
            return;
        }
        if (document.querySelector('#'+type+'serverlist ul li[servername="' + escapeSelector(sname) + '"]') !== null) {
            showAlert(t('gpxedit', 'A server with this name already exists'),
                      t('gpxedit', 'Impossible to add tile server'));
            return;
        }
        (el('#'+type+'servername') as HTMLInputElement).value = '';
        (el('#'+type+'serverurl') as HTMLInputElement).value = '';

        var req = {
            servername: sname,
            serverurl: surl,
            type: type,
            layers: slayers,
            version: sversion,
            tformat: sformat,
            opacity: sopacity,
            transparent: stransparent,
            minzoom: sminzoom,
            maxzoom: smaxzoom,
            attribution: '',
            referrerPolicy: ''
        };
        var url = generateUrl('/apps/gpxedit/addTileServer');
        postForm(url, req).then(function (response) {
            if (response.done) {
                var serverList = el('#'+type+'serverlist ul');
                if (serverList !== null) {
                    var newItem = document.createElement('li');
                    newItem.style.display = 'none';
                    newItem.setAttribute('servername', sname);
                    newItem.title = surl;
                    newItem.innerHTML = escapeHtml(sname) + ' <button>' +
                        '<i class="fa fa-trash" aria-hidden="true" style="color:red;"></i> ' +
                        t('gpxedit', 'Delete') +
                        '</button>';
                    serverList.prepend(newItem);
                    fadeIn(newItem);
                }

                if (type === 'tile') {
                    // add tile server in leaflet control
                    var newlayer: any = new L.TileLayer(surl,
                        {minZoom: sminzoom, maxZoom: smaxzoom, attribution: ''} as any);
                    gpxedit.activeLayers!.addBaseLayer(newlayer, sname);
                    gpxedit.baseLayers[sname] = newlayer;
                }
                else if (type === 'tilewms'){
                    // add tile server in leaflet control
                    var newlayer: any = (L.tileLayer as any).wms(surl,
                        {format: sformat, version: sversion, layers: slayers, minZoom: sminzoom, maxZoom: smaxzoom, attribution: ''});
                    gpxedit.activeLayers!.addBaseLayer(newlayer, sname);
                    gpxedit.overlayLayers[sname] = newlayer;
                }
                if (type === 'overlay') {
                    // add tile server in leaflet control
                    var newlayer: any = new L.TileLayer(surl,
                        {minZoom: sminzoom, maxZoom: smaxzoom, transparent: stransparent, opcacity: sopacity, attribution: ''} as any);
                    gpxedit.activeLayers!.addOverlay(newlayer, sname);
                    gpxedit.baseLayers[sname] = newlayer;
                }
                else if (type === 'overlaywms'){
                    // add tile server in leaflet control
                    var newlayer: any = (L.tileLayer as any).wms(surl,
                        {layers: slayers, version: sversion, transparent: stransparent, opacity: sopacity, format: sformat, attribution: '', minZoom: sminzoom, maxZoom: smaxzoom});
                    gpxedit.activeLayers!.addOverlay(newlayer, sname);
                    gpxedit.overlayLayers[sname] = newlayer;
                }
                showSuccess(t('gpxedit', 'Tile server "{ts}" has been added', {ts: sname}));
            }
            else{
                showError(t('gpxedit', 'Failed to add tile server "{ts}"', {ts: sname}));
            }
        }).catch(function() {
            showError(t('gpxedit', 'Failed to add tile server "{ts}"', {ts: sname}));
        });
    }

    // affects future markers and also existing ones
    function updateLeafletDrawMarkerStyle() {
        var markerStyleSelect = el('#markerstyleselect') as HTMLSelectElement;
        var wst = markerStyleSelect.value;
        var theclass = symbolSelectClasses[wst];
        markerStyleSelect.className = '';
        markerStyleSelect.removeAttribute('style');
        if (theclass) {
            markerStyleSelect.classList.add(theclass);
        }
        else if (wst !== '') {
            var url = generateUrl('/apps/gpxedit/getExtraSymbol?');
            var fullurl = url + 'name=' + encodeURI(wst + '.png');
            markerStyleSelect.style.cssText =
                'background: url(\'' + fullurl + '\') no-repeat ' +
                'right 8px center rgba(240, 240, 240, 0.90);' +
                'background-size: contain;';
        }
        var theicon = symbolIcons[wst];
        (gpxedit.map as any).pm.Draw.Marker.setOptions({
            snapDistance: 10,
            cursorMarker: false,
            hideMiddleMarkers: true,
            markerStyle: {
                icon: theicon
            },
            hintlineStyle: {
                dashArray: [0, 0],
            }
        });

        (gpxedit.map as any).pm.Draw.Line.setOptions({
            // We show our own tooltips
            tooltips: false
        });
    }

    function restoreOptions(onDone?: () => void) {
        var url = generateUrl('/apps/gpxedit/getOptionsValues');
        var req = {
        };
        postForm(url, req).then(function (response) {
            applyOptionsValues(response.values);
            if (onDone) {
                onDone();
            }
        }).catch(function() {
            showAlert(t('gpxedit', 'Failed to restore options values'),
                      t('gpxedit', 'Error'));
            if (onDone) {
                onDone();
            }
        });
    }

    function applyOptionsValues(optionsValues: any) {
        optionsValues = JSON.parse(optionsValues || '{}');
        if (optionsValues) {
            if (    optionsValues.markerstyle !== undefined
                 && symbolIcons.hasOwnProperty(optionsValues.markerstyle)
            ) {
                (el('#markerstyleselect') as HTMLSelectElement).value = optionsValues.markerstyle;
            }
            if (optionsValues.tooltipstyle !== undefined) {
                (el('#tooltipstyleselect') as HTMLSelectElement).value = optionsValues.tooltipstyle;
            }
            if (optionsValues.unit !== undefined) {
                (el('#unitselect') as HTMLSelectElement).value = optionsValues.unit;
            }
            if (optionsValues.routingForWaypoints !== undefined) {
                (el('#routingForWaypoints') as HTMLSelectElement).value = optionsValues.routingForWaypoints;
            }
            if (optionsValues.clearbeforeload !== undefined) {
                (el('#clearbeforeload') as HTMLInputElement).checked = !!optionsValues.clearbeforeload;
            }
            if (optionsValues.symboloverwrite !== undefined) {
                (el('#symboloverwrite') as HTMLInputElement).checked = !!optionsValues.symboloverwrite;
            }
            if (optionsValues.fetchElevationForRoutes !== undefined) {
                (el('#fetchaltitudeforroutes') as HTMLInputElement).checked = !!optionsValues.fetchElevationForRoutes;
            }
            if (optionsValues.approximateele !== undefined) {
                (el('#approximateele') as HTMLInputElement).checked = !!optionsValues.approximateele;
                //L.drawLocal.edit.approximateElevations = el('#approximateele').checked;
            }
            if (optionsValues.tilelayer !== undefined) {
                gpxedit.restoredTileLayer = optionsValues.tilelayer;
            }
        }
    }

    function saveOptions() {
        var optionsValues: any = {};
        optionsValues.markerstyle = (el('#markerstyleselect') as HTMLSelectElement).value;
        optionsValues.tooltipstyle = (el('#tooltipstyleselect') as HTMLSelectElement).value;
        optionsValues.unit = (el('#unitselect') as HTMLSelectElement).value;
        optionsValues.routingForWaypoints = (el('#routingForWaypoints') as HTMLSelectElement).value;
        optionsValues.fetchElevationForRoutes = (el('#fetchaltitudeforroutes') as HTMLInputElement).checked;
        optionsValues.clearbeforeload = (el('#clearbeforeload') as HTMLInputElement).checked;
        optionsValues.symboloverwrite = (el('#symboloverwrite') as HTMLInputElement).checked;
        optionsValues.approximateele = (el('#approximateele') as HTMLInputElement).checked;
        optionsValues.tilelayer = gpxedit.activeLayers!.getActiveBaseLayer().name;
        //alert('to save: '+JSON.stringify(optionsValues));

        var req = {
            optionsValues: JSON.stringify(optionsValues)
        };
        var url = generateUrl('/apps/gpxedit/saveOptionsValues');
        postForm(url, req).then(function (response) {
            //alert(response);
        }).catch(function() {
            showAlert(t('gpxedit', 'Failed to save options values'),
                      t('gpxedit', 'Error'));
        });
    }

    function fillWaypointStyles() {
        var markerStyleSelect = el('select#markerstyleselect') as HTMLSelectElement;
        for (var st in symbolIcons) {
            var option = document.createElement('option');
            option.value = st;
            option.textContent = st;
            markerStyleSelect.appendChild(option);
        }
        markerStyleSelect.value = 'marker';
    }

    function addExtraSymbols() {
        var url = generateUrl('/apps/gpxedit/getExtraSymbol?');
        els('ul#extrasymbols li').forEach(function(li) {
            var name = li.getAttribute('name');
            var smallname = li.innerHTML.trim();
            var fullurl = url + 'name=' + encodeURI(name || '');
            var d = L.icon({
                iconUrl: fullurl,
                iconSize: L.point(24, 24),
                iconAnchor: [12, 12]
            });
            symbolIcons[smallname] = d;
        });
    }

    function addPointWithElevation(workingLayer, points) {
        const last = points[points.length - 1]

        var url = generateUrl('/apps/gpxedit/mapbox/elevation');
        axios.get(url, {
            params: {
                lat: last.lat,
                lng: last.lng
            }
        }).then(response => {
            if (!response.data || response.data.error !== undefined) {
                showError(response.data.error);
                workingLayer._routePointCount.push(1);
                return;
            }

            const pointWithElevation = L.latLng(last.lat, last.lng, response.data.elevation)

            points.pop()
            points.push(pointWithElevation)
            workingLayer.setLatLngs(points);

            workingLayer._routePointCount.push(1);

            storeDistanceInformation()
            const lastPoint = points[points.length - 1]
            if (gpxedit.lastDistanceInformation.lastPoint) {
                gpxedit.lastDistanceInformation.distance += getDistance(
                    gpxedit.lastDistanceInformation.lastPoint,
                    pointWithElevation
                );

                const elevationDifference = response.data.elevation - (gpxedit.lastDistanceInformation.lastPoint.alt || 0)
                if (elevationDifference > 0) {
                    gpxedit.lastDistanceInformation.elevationUp += elevationDifference;
                } else {
                    gpxedit.lastDistanceInformation.elevationDown += Math.abs(elevationDifference);
                }
            }
            gpxedit.lastDistanceInformation.lastPoint = lastPoint
            gpxedit.lastDistanceInformation.lastPointInformation = null
            displayDistanceTooltip(lastPoint)
            showElevationChart(workingLayer)
        }).catch(() => {
            showError("Failed to get elevation from server");
        });
    }

    /** 
     * Stores the current distance information in history. Should be called
     * when the infos are modified after adding a route polyline
     */
    function storeDistanceInformation() {
        gpxedit.historyDistanceInformation.push({
            ...gpxedit.lastDistanceInformation
        })
    }

    /** Adds intermediate routing waypoints from the last added point */
    function routePolyline(workingLayer, disableRouting = false) {
        if (workingLayer._routePointCount === undefined) {
            workingLayer._routePointCount = [];
        }

        // Configuration values
        const profile = (el('#routingForWaypoints') as HTMLSelectElement).value;
        const elevation = (el('#fetchaltitudeforroutes') as HTMLInputElement).checked;

        let points = workingLayer.getLatLngs();
        const handleDefault = () => {
            if(elevation && points.length > 0) {
                addPointWithElevation(workingLayer, points)
                return
            }

            workingLayer._routePointCount.push(1);

            storeDistanceInformation()
            const lastPoint = points[points.length - 1]
            if (gpxedit.lastDistanceInformation.lastPoint) {
                gpxedit.lastDistanceInformation.distance += getDistance(
                    gpxedit.lastDistanceInformation.lastPoint,
                    lastPoint
                );
            }
            gpxedit.lastDistanceInformation.lastPoint = lastPoint
            gpxedit.lastDistanceInformation.lastPointInformation = null
            displayDistanceTooltip(lastPoint)
        }

        if (points.length < 2 || !profile || disableRouting) {
            handleDefault()
            return;
        }

        const start = points[points.length - 2];
        const end = points[points.length - 1];

        var url = generateUrl('/apps/gpxedit/mapbox/routing');
        axios.get(url, {params: {
            startLat: start.lat,
            startLng: start.lng,
            endLat: end.lat,
            endLng: end.lng,
            profile: profile,
            fetchElevation: elevation
        }}).then(response => {
            if (!response.data || response.data.error !== undefined) {
                showError(response.data.error);
                workingLayer._routePointCount.push(1);
                return;
            }

            // Remove the last two points as we want to replace them by the snapped ones
            points.pop(); points.pop();

            // Add all routing points
            let routeLatLngs = response.data.route.map(coord => {
                const lat = coord[1];
                const lng = coord[0];
                const ele = coord.length > 2 ? coord[2] : undefined;
                return (ele !== undefined && !isNaN(ele)) ? L.latLng(lat, lng, ele) : L.latLng(lat, lng);
            });
            workingLayer._routePointCount.push(routeLatLngs.length - 1)
            points = points.concat(routeLatLngs)

            storeDistanceInformation()
            gpxedit.lastDistanceInformation.distance += response.data.distance
            gpxedit.lastDistanceInformation.duration += response.data.duration
            gpxedit.lastDistanceInformation.elevationUp += (response.data.elevationUp || 0)
            gpxedit.lastDistanceInformation.elevationDown += (response.data.elevationDown || 0)
            gpxedit.lastDistanceInformation.lastPointInformation = {
                distance: response.data.distance,
                duration: response.data.duration,
                elevationUp: response.data.elevationUp || 0,
                elevationDown: response.data.elevationDown || 0
            }

            const lastPoint = routeLatLngs[routeLatLngs.length - 1]
            gpxedit.lastDistanceInformation.lastPoint = lastPoint
            displayDistanceTooltip(lastPoint)
            
            workingLayer.setLatLngs(points)
            if(elevation) showElevationChart(workingLayer)
        }).catch(function() {
            showError("Failed to get route from server");
            handleDefault()
        });
    }

    /** Removes the previously added route polyline from the working layer */
    function removeRoutePolyline(options) {
        const workingLayer = options._layer
        if (!workingLayer._routePointCount || workingLayer._routePointCount.length === 0) {
            console.log("No route point to remove")
            return
        }

        const countToRemove = workingLayer._routePointCount.pop()
        if (countToRemove <= 0) {
            return
        }
        workingLayer.setLatLngs(workingLayer.getLatLngs().slice(0, -countToRemove))

        // Remove geoman pointer indicator
        const marker = options._markers.pop()
        if (marker) {
            marker.remove();
        }

        gpxedit.lastDistanceInformation = gpxedit.historyDistanceInformation.pop()!

        if ((el('#fetchaltitudeforroutes') as HTMLInputElement).checked) {
            showElevationChart(workingLayer)
        }
    }

    function getDistance(latlng1, latlng2) {
        return gpxedit.map.distance(latlng1, latlng2);
    }

    function formatDistance(distanceMeters) {
        const distanceKm = distanceMeters / 1000;
        return distanceKm.toFixed(2) + ' km';
    }

    function formatDuration(prefix, durationSeconds) {
        if(durationSeconds == 0) {
            return ""
        }

        const hours = Math.floor(durationSeconds / 3600);
        const minutes = Math.floor((durationSeconds % 3600) / 60);
        const seconds = Math.round(durationSeconds % 60);
        return `${prefix} ${hours > 0 ? hours + ':' : ''}${minutes < 10 ? '0' : ''}${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
    }

    function formatElevation(prefix, up, down) {
        if (up == null && down == null) {
            return ""
        }

        return `${prefix} ↑${up.toFixed(0)} m ↓${down.toFixed(0)} m`;
    }

    function getDistanceSummary(distanceFromLastPoint = 0) {
        const totalDistance = gpxedit.lastDistanceInformation.distance + distanceFromLastPoint;
        const totalDuration = gpxedit.lastDistanceInformation.duration;
        const elevationUp = gpxedit.lastDistanceInformation.elevationUp;
        const elevationDown = gpxedit.lastDistanceInformation.elevationDown;

        return `${t('gpxedit', 'Total')}: ${formatDistance(totalDistance)} ${formatDuration("|", totalDuration)} ${formatElevation("|", elevationUp, elevationDown)}`
    }

    /** Displays a simple tooltip showing distance information */
    function displayDistanceTooltip(currentLatLng) {
        // Erster Punkt setzen, wenn noch keiner vorhanden
        if (gpxedit.lastDistanceInformation.lastPoint == null) {
            if (gpxedit.distanceTooltip) {
                gpxedit.map.removeLayer(gpxedit.distanceTooltip);
                gpxedit.distanceTooltip = null
            }

            return
        }

        const lastPoint = gpxedit.lastDistanceInformation.lastPoint
        const distanceFromLastPoint = getDistance(lastPoint, currentLatLng);

        let tooltipText = `
            ${getDistanceSummary(distanceFromLastPoint)}<br>
            ${t('gpxedit', 'Mouse')}: ${formatDistance(distanceFromLastPoint)}
        `;
        if (gpxedit.lastDistanceInformation.lastPointInformation) {
            tooltipText += `<br>
                ${t('gpxedit', 'Last point')}: ${formatDistance(gpxedit.lastDistanceInformation.lastPointInformation.distance)} ${formatDuration("|", gpxedit.lastDistanceInformation.lastPointInformation.duration)} ${formatElevation("|", gpxedit.lastDistanceInformation.lastPointInformation.elevationUp, gpxedit.lastDistanceInformation.lastPointInformation.elevationDown)}<br>
            `
        }

        if (!gpxedit.distanceTooltip) {
            gpxedit.distanceTooltip = L.tooltip(currentLatLng, {
                permanent: false,
                direction: 'top',
                className: 'distance-tooltip',
                offset: [0, -15],
            })
        }

        if(gpxedit.distanceTooltip && !gpxedit.map.hasLayer(gpxedit.distanceTooltip)) {
            gpxedit.distanceTooltip.addTo(gpxedit.map)
        }

        gpxedit.distanceTooltip
            .setLatLng(currentLatLng)
            .setContent(tooltipText);
    }

    function saveAction(targetPath: string) {
        showExportingAnimation();
        var saveName = (el('input#saveName') as HTMLInputElement).value;
        if (!endsWith(saveName, '.gpx')) {
            saveName = saveName + '.gpx';
        }
        var saveFilePath = targetPath + '/' + saveName;
        var gpxText = generateGpx();
        hideExportingAnimation();
        (el('#savingpc') as HTMLElement).textContent = '0';
        showSavingAnimation();
        var req = {
            path: saveFilePath,
            content: gpxText
        };
        var url = generateUrl('/apps/gpxedit/savegpx');
        // axios can only report the download progress of the response
        postForm(url, req, function(evt: any) {
            if (evt.total) {
                var percentComplete = evt.loaded / evt.total * 100;
                (el('#savingpc') as HTMLElement).textContent = String(parseInt(String(percentComplete)));
            }
        }).then(function (response: any) {
            hideSavingAnimation();
            if (response.status === 'fiw') {
                showSaveFailAnimation(
                    saveFilePath,
                    t('gpxedit', 'Impossible to write file') + ' : ' +
                    t('gpxedit', 'write access denied')
                );
            }
            else if (response.status === 'fu') {
                showSaveFailAnimation(
                    saveFilePath,
                    t('gpxedit', 'Impossible to write file') + ' : ' +
                    t('gpxedit', 'folder does not exist')
                );
            }
            else if (response.status === 'fw') {
                showSaveFailAnimation(
                    saveFilePath,
                    t('gpxedit', 'Impossible to write file') + ' : ' +
                    t('gpxedit', 'folder write access denied')
                );
            }
            else if (response.status === 'bfn') {
                showSaveFailAnimation(
                    saveFilePath,
                    t('gpxedit', 'Bad file name, must end with ".gpx"')
                );
            }
            else{
                showSaveSuccessAnimation(saveFilePath);
            }
        }).catch(function() {
            hideSavingAnimation();
            showSaveFailAnimation(
                saveFilePath,
                t('gpxedit', 'Failed to communicate with the server')
            );
        });
    }

    function onReady(callback) {
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', callback);
        } else {
            callback();
        }
    }

    onReady(function() {
        gpxedit.username = (el('p#username') as HTMLElement).innerHTML.trim();
        document.onkeydown = checkKey;
        addExtraSymbols();
        fillWaypointStyles();
        restoreOptions();
        load_map();

        (el('select#unitselect') as HTMLSelectElement).addEventListener('change', function() {
            saveOptions();
        });
        (el('select#routingForWaypoints') as HTMLSelectElement).addEventListener('change', function() {
            saveOptions();
        });
        (el('select#markerstyleselect') as HTMLSelectElement).addEventListener('change', function() {
            updateLeafletDrawMarkerStyle();
            saveOptions();
        });
        (el('select#tooltipstyleselect') as HTMLSelectElement).addEventListener('change', function() {
            updateLeafletDrawMarkerStyle();
            saveOptions();
        });
        document.body.addEventListener('change', function(e) {
            const target = e.target as Element;
            if (target && target.matches('#symboloverwrite')) {
                updateLeafletDrawMarkerStyle();
                saveOptions();
            }
        });
        // to set the draw style
        updateLeafletDrawMarkerStyle();
        document.body.addEventListener('change', function(e) {
            const target = e.target as Element;
            if (target && target.matches('#clearbeforeload')) {
                saveOptions();
            }
        });
        document.body.addEventListener('change', function(e) {
            const target = e.target as Element;
            if (target && target.matches('#approximateele')) {
                //L.drawLocal.edit.approximateElevations = e.target.checked;
                saveOptions();
            }
        });
        document.body.addEventListener('change', function(e) {
            const target = e.target as Element;
            if (target && target.matches('#fetchaltitudeforroutes')) {
                saveOptions();
            }
        });
        document.body.addEventListener('click', function(e) {
            const target = e.target as Element;
            if (!target || !target.closest('button.popupOkButton')) {
                return;
            }
            var okButton = target.closest('button.popupOkButton') as HTMLElement;
            var buttonParent = okButton.parentElement as HTMLElement;
            var id = parseInt(okButton.getAttribute('layerid') as string);
            var name = (buttonParent.querySelector('.layerName') as HTMLInputElement).value;
            var linkText = (buttonParent.querySelector('.layerLinkText') as HTMLInputElement).value;
            var linkUrl = (buttonParent.querySelector('.layerLinkUrl') as HTMLInputElement).value;
            var description = (buttonParent.querySelector('.layerDesc') as HTMLTextAreaElement).value;
            var comment = (buttonParent.querySelector('.layerCmt') as HTMLTextAreaElement).value;
            var symbolSelect = buttonParent.querySelector('select[role=symbol]') as HTMLSelectElement | null;
            var symbol = symbolSelect ? symbolSelect.value : undefined;
            var wst = (el('#markerstyleselect') as HTMLSelectElement).value;
            var tst = (el('#tooltipstyleselect') as HTMLSelectElement).value;
            var symboo = (el('#symboloverwrite') as HTMLInputElement).checked;
            var type = gpxedit.layersData[id].layer.type;

            gpxedit.layersData[id].name = name;
            gpxedit.layersData[id].description = description;
            gpxedit.layersData[id].comment = comment;
            gpxedit.layersData[id].linkText = linkText;
            gpxedit.layersData[id].linkUrl = linkUrl;
            if (symbol !== 'unknown') {
                gpxedit.layersData[id].symbol = symbol;
            }
            gpxedit.layersData[id].layer.unbindTooltip();
            if (type === 'marker') {
                if (symbol === 'unknown') {
                    // pass
                }
                else if (    symboo && symbol !== ''
                          && symbolIcons.hasOwnProperty(symbol as string)
                ) {
                    gpxedit.layersData[id].layer.setIcon(symbolIcons[symbol as string]);
                }
                else{
                    var theicon = symbolIcons[wst];
                    gpxedit.layersData[id].layer.setIcon(theicon);
                }
                var lat = (buttonParent.querySelector('.layerLat') as HTMLInputElement).value;
                var lon = (buttonParent.querySelector('.layerLon') as HTMLInputElement).value;
                var latlng = L.latLng(parseFloat(lat), parseFloat(lon));
                gpxedit.layersData[id].layer.setLatLng(latlng);
            }
            if (name !== '') {
                if (tst === 'p') {
                    gpxedit.layersData[id].layer.bindTooltip(
                        name,
                        {permanent: true}
                    );
                }
                else{
                    gpxedit.layersData[id].layer.bindTooltip(
                        name,
                        {sticky: true}
                    );
                }
            }

            gpxedit.map.closePopup();
        });

        (el('button#clearButton') as HTMLElement).addEventListener('click', function() {
            var cancelButton = el('.leaflet-draw .leaflet-draw-section:nth-child(2) li:nth-child(2) a') as HTMLElement | null;
            if (cancelButton && !!(cancelButton.offsetWidth || cancelButton.offsetHeight || cancelButton.getClientRects().length)) {
                cancelButton.click();
            }
            clear();
        });
        (el('button#loadButton') as HTMLElement).addEventListener('click', function() {
            var cancelButton = el('.leaflet-draw .leaflet-draw-section:nth-child(2) li:nth-child(2) a') as HTMLElement | null;
            if (cancelButton && !!(cancelButton.offsetWidth || cancelButton.offsetHeight || cancelButton.getClientRects().length)) {
                cancelButton.click();
            }

            pickPath(t('gpxedit', 'Load file (gpx, kml, csv, png)'), null, false)
                .then(function(node) {
                    if(node !== null) loadAction(node);
                })
                .catch(function() {
                    // the file picker was closed without picking anything
                });
        });

        (el('button#loadFolderButton') as HTMLElement).addEventListener('click', function() {
            var type = (el('select#loadtypeselect') as HTMLSelectElement).value;
            pickPath(
                t('gpxedit', 'Load folder') + ' (' + t('gpxedit', type) +')',
                "httpd/unix-directory", true,
            )
                .then(function(node) {
                    loadFolderAction(node?.path ?? "");
                })
                .catch(function() {
                    // the file picker was closed without picking anything
                });
        });

        (el('button#saveButton') as HTMLElement).addEventListener('click', function() {
            if (gpxedit.drawLayer.getLayers().length === 0) {
                showFailAnimation(t('gpxedit', 'There is nothing to save'));
            }
            else{
                var filename = (el('#saveName') as HTMLInputElement).value;
                pickPath(
                    t('gpxedit', 'Where to save'),
                    "httpd/unix-directory", true,
                )
                    .then(function(node) {
                        saveAction(node?.path ?? "");
                    })
                    .catch(function() {
                        // the file picker was closed without picking anything
                    });
            }
        });

        // Custom tile server management
        document.body.addEventListener('click', function(e) {
            const target = e.target as Element;
            var button = target && target.closest('#tileserverlist button') as HTMLElement | null;
            if (button) {
                deleteTileServer(button.parentElement, 'tile');
            }
        });
        (el('#addtileserver') as HTMLElement).addEventListener('click', function() {
            addTileServer('tile');
        });
        document.body.addEventListener('click', function(e) {
            const target = e.target as Element;
            var button = target && target.closest('#overlayserverlist button') as HTMLElement | null;
            if (button) {
                deleteTileServer(button.parentElement, 'overlay');
            }
        });
        (el('#addoverlayserver') as HTMLElement).addEventListener('click', function() {
            addTileServer('overlay');
        });

        document.body.addEventListener('click', function(e) {
            const target = e.target as Element;
            var button = target && target.closest('#tilewmsserverlist button') as HTMLElement | null;
            if (button) {
                deleteTileServer(button.parentElement, 'tilewms');
            }
        });
        (el('#addtileserverwms') as HTMLElement).addEventListener('click', function() {
            addTileServer('tilewms');
        });
        document.body.addEventListener('click', function(e) {
            const target = e.target as Element;
            var button = target && target.closest('#overlaywmsserverlist button') as HTMLElement | null;
            if (button) {
                deleteTileServer(button.parentElement, 'overlaywms');
            }
        });
        (el('#addoverlayserverwms') as HTMLElement).addEventListener('click', function() {
            addTileServer('overlaywms');
        });

        document.body.addEventListener('change', function(e) {
            const target = e.target as HTMLSelectElement;
            if (!target || !target.matches('select[role=symbol]')) {
                return;
            }
            var symbolSelect = target;
            symbolSelect.className = '';
            symbolSelect.removeAttribute('style');
            if (symbolSelectClasses.hasOwnProperty(symbolSelect.value)) {
                symbolSelect.classList.add(symbolSelectClasses[symbolSelect.value]);
            }
            else if (symbolSelect.value !== '') {
                var url = generateUrl('/apps/gpxedit/getExtraSymbol?');
                var fullurl = url + 'name=' + encodeURI(symbolSelect.value + '.png');
                symbolSelect.style.cssText =
                    'background: url(\'' + fullurl + '\') no-repeat ' +
                    'right 8px center rgba(240, 240, 240, 0.90);' +
                    'background-size: contain;';
            }
        });

        // load a file if 'file' GET url parameter was given
        var fileparam = getUrlParameter('file');
        if (fileparam && fileparam !== undefined) {
            loadFile(fileparam);

            // Set save name
            const parts = fileparam.split("/");
            (el('input#saveName') as HTMLInputElement).value = parts[parts.length-1].replace(/\.[^/.]+$/, '') + ".gpx"
        }

        // load a directory if 'dir' GET url parameter was given
        var dirparam = getUrlParameter('dir');
        if (dirparam && dirparam !== undefined) {
            loadFolderAction(dirparam);
        }

        gpxedit.map.on('middlehover', function(m) {
            gpxedit.hovermiddlemarker = m as unknown as L.Events;
        });
        gpxedit.map.on('middlehoverout', function() {
            gpxedit.hovermiddlemarker = null;
        });

        document.body.addEventListener('click', function(e) {
            const evtTarget = e.target as Element;
            var title = evtTarget && evtTarget.closest('h3.customtiletitle') as HTMLElement | null;
            if (!title) {
                return;
            }
            var forAttr = title.getAttribute('for') as string;
            var target = document.getElementById(forAttr);
            if (target === null) {
                return;
            }
            var icon = title.querySelector('i');
            if (target.style.display === 'none' || window.getComputedStyle(target).display === 'none') {
                target.style.display = 'block';
                if (icon) {
                    icon.classList.remove('fa-angle-double-up');
                    icon.classList.add('fa-angle-double-down');
                }
            }
            else{
                target.style.display = 'none';
                if (icon) {
                    icon.classList.remove('fa-angle-double-down');
                    icon.classList.add('fa-angle-double-up');
                }
            }
        });

        (el('#metadatalabel') as HTMLElement).addEventListener('click', function(e) {
            var metadata = el('div#metadata') as HTMLElement;
            var icon = (e.currentTarget as HTMLElement).querySelector('i');
            if (metadata.style.display === 'block') {
                metadata.style.display = 'none';
                if (icon) {
                    icon.classList.remove('fa-angle-double-up');
                    icon.classList.add('fa-angle-double-down');
                }
            }
            else{
                metadata.style.display = 'block';
                if (icon) {
                    icon.classList.remove('fa-angle-double-down');
                    icon.classList.add('fa-angle-double-up');
                }
            }
        });
    });
})(OC)
