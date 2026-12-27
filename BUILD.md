## Installation

```sh
sudo npm install -g sass-embedded@1.85.1
```

## Build

```sh
npm ci
npm run build
sass css:css --no-source-map
```

## On Route change

```sh
systemctl restart php8.5-fpm.service
```