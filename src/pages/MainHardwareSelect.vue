<script setup>
import {ref, watch, watchPostEffect} from 'vue';
import {store} from '../js/state';
import {t} from '../i18n'
import {compareSemanticVersions, compareSemanticVersionsRC} from '../js/version';
import LuaInstallDialog from '../components/LuaInstallDialog.vue';

let firmware = ref(null);
let flashBranch = ref(false);
let hardware = ref(null);
let versions = ref([]);
let vendors = ref([]);
let radios = ref([]);
let targets = ref([]);
let luaDialog = ref(false);
let hasUrlParams = ref(false);

function setTargetFromParams() {
  let urlParams = new URLSearchParams(window.location.search);
  let target = urlParams.get('target');
  if (target) {
    hasUrlParams.value = true;
    store.target = {
      vendor: target.split('.')[0],
      radio: target.split('.')[1],
      target: target.split('.')[2],
      config: {}
    }
  }
}

function metadataUrl(path) {
  if (window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone) return path
  return `${path}?view=browser`
}

watchPostEffect(() => {
  fetch(metadataUrl(`./assets/${store.firmware}/index.json`)).then(r => r.json()).then(r => {
    firmware.value = r
  })
})

function updateVersions() {
  if (firmware.value) {
    hardware.value = null
    store.version = null
    versions.value = []
    if (flashBranch.value) {
      Object.entries(firmware.value.branches).forEach(([key, value]) => {
        versions.value.push({title: key, value: value})
        if (!store.version) store.version = value
      })
      Object.entries(firmware.value.tags).forEach(([key, value]) => {
        if (key.indexOf('-') !== -1) versions.value.push({title: key, value: value})
      })
      versions.value = versions.value.sort((a, b) => a.title.localeCompare(b.title))
    } else {
      let first = true;
      Object.keys(firmware.value.tags).sort(compareSemanticVersions).reverse().forEach((key) => {
        if (key.indexOf('-') === -1 || first) {
          versions.value.push({title: key, value: firmware.value.tags[key]})
          if (!store.version && key.indexOf('-') === -1) store.version = firmware.value.tags[key]
          first = false
        }
      })
    }
  }
}

watch(firmware, updateVersions)
watch(flashBranch, updateVersions)

watch([() => store.version, versions], () => {
  const item = versions.value.find(x => x.value === store.version)
  store.versionLabel = item ? item.title : null
}, { immediate: true })

watchPostEffect(() => {
  if (store.version) {
    store.folder = `./assets/${store.firmware}`

    fetch(metadataUrl(`./assets/${store.firmware}/hardware/targets.json`)).then(r => r.json()).then(r => {
      hardware.value = r
      store.vendor = null
      vendors.value = []
      for (const [k, v] of Object.entries(hardware.value)) {
        let hasTargets = false;
        Object.keys(v).forEach(type => hasTargets |= type.startsWith(store.targetType))
        if (hasTargets && v.name) vendors.value.push({title: v.name, value: k})
      }
      vendors.value.sort((a, b) => a.title.localeCompare(b.title))
    }).catch((_ignore) => {
    })
  }
})

const radioTitles = {
  'tx_2400': '2.4GHz Transmitter',
  'tx_900': '900MHz Transmitter',
  'tx_dual': 'Dual 2.4GHz/900MHz Transmitter',
  'rx_2400': '2.4GHz Receiver',
  'rx_900': '900MHz Receiver',
  'rx_dual': 'Dual 2.4GHz/900MHz Receiver',
}

watchPostEffect(() => {
  radios.value = []
  let keepTarget = false
  if (store.vendor && hardware.value) {
    Object.keys(hardware.value[store.vendor]).forEach(k => {
      if (k.startsWith(store.targetType)) radios.value.push({title: radioTitles[k], value: k})
      if (store.target && store.target.vendor === store.vendor && store.target.radio === k) keepTarget = true
    })
    if (radios.value.length === 1) {
      store.radio = radios.value[0].value
      keepTarget = true
    }
  }
  if (!keepTarget) store.radio = null
})

watchPostEffect(() => {
  targets.value = []
  let keepTarget = false
  if (store.version && hardware.value) {
    setTargetFromParams()
    const version = versions.value.find(x => x.value === store.version).title
    for (const [vk, v] of Object.entries(hardware.value)) {
      if (vk === store.vendor || store.vendor === null) {
        for (const [rk, r] of Object.entries(v)) {
          if (rk.startsWith(store.targetType) && (rk === store.radio || store.radio === null)) {
            for (const [ck, c] of Object.entries(r)) {
              if (flashBranch.value || compareSemanticVersionsRC(version, c.min_version) >= 0) {
                targets.value.push({title: c.product_name, value: {vendor: vk, radio: rk, target: ck, config: c}})
                if (store.target && store.target.vendor === vk && store.target.radio === rk && store.target.target === ck) {
                  store.target.config = c
                  keepTarget = true
                }
              }
            }
          }
        }
      }
    }
  }
  targets.value.sort((a, b) => a.title.localeCompare(b.title))
  if (!keepTarget) store.target = null
})

watch(() => store.target, (v, _oldValue) => {
  if (v) {
    store.vendor = v.vendor
    store.radio = v.radio
  }
})

function flashType() {
  return flashBranch.value ? t('WebFlasher.Branches') : t('FirmwareVersionForm.Releases')
}
</script>

<template>
  <!-- Branch builds are not in the published site for now (GitHub Pages 1GB limit), so the toggle is hidden
  <VRow justify="end">
    <VSwitch v-model="flashBranch" :label="flashType()" color="secondary"/>
  </VRow>
  -->

  <VContainer max-width="600px">
    <VCardTitle>{{ t('WebFlasher.HardwareSelection') }}</VCardTitle>
    <VCardText>{{ t('WebFlasher.HardwareSelectionDescription') }}</VCardText>
    <br>
    <VSelect :items="versions" v-model="store.version" density="compact" :label="t('ConfiguratorView.FirmwareVersion')"/>
    <VSelect :items="vendors" v-model="store.vendor" density="compact" :label="t('WebFlasher.HardwareVendor')"
             :disabled="!store.version || hasUrlParams"/>
    <VSelect :items="radios" v-model="store.radio" density="compact" :label="t('WebFlasher.RadioFrequency')"
             :disabled="!store.vendor || hasUrlParams"/>
    <VAutocomplete :items="targets" v-model="store.target" density="compact" :label="t('WebFlasher.HardwareTarget')"
             :disabled="!store.version || hasUrlParams"/>
    <VBtn prepend-icon="mdi-sd" @click="luaDialog = true">{{ t('WebFlasher.InstallLuaScript') }}</VBtn>
    <LuaInstallDialog v-model="luaDialog"/>
  </VContainer>
</template>