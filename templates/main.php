<?php
script('gpxedit', 'detect_timezone');
script('gpxedit', 'moment-timezone-with-data.min');
script('gpxedit', 'gpxedit');

style('gpxedit', 'style');
style('gpxedit', 'leaflet');
style('gpxedit', 'L.Control.MousePosition');
style('gpxedit', 'Control.Geocoder');
style('gpxedit', 'leaflet-sidebar');
style('gpxedit', 'Control.MiniMap');
style('gpxedit', 'font-awesome.min');
style('gpxedit', 'gpxedit');
style('gpxedit', 'leaflet-geoman');
style('gpxedit', 'Leaflet.LinearMeasurement');
// Styles bundled with the npm packages (moved to css/ by the vite build)
style('gpxedit', 'gpxedit-packages');

?>

<div id="app">
    <div id="app-content">
        <?php print_unescaped($this->inc('gpxcontent')); ?>
    </div>
</div>
