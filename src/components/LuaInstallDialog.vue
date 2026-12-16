<script setup>
import {ref, watch} from 'vue'
import {t} from '../i18n'
import {canWriteToDisk, fetchLuaVersion, installLua, looksLikeSdCard, LUA_FOLDER, PACKAGES, pickSdCard} from '../js/luaInstall'

const open = defineModel({type: Boolean, default: false})

const supported = canWriteToDisk()
const version = ref(null)
const pkg = ref('standard')
const removeOld = ref(true)
const step = ref('intro')   // intro | confirm | installing | done | error
const progress = ref(0)
const fileCount = ref(0)
const error = ref('')
let sdCard = null

watch(open, (isOpen) => {
  if (isOpen) {
    step.value = 'intro'
    error.value = ''
    progress.value = 0
    sdCard = null
    if (!version.value) fetchLuaVersion().then(v => version.value = v).catch(() => version.value = null)
  }
})

async function selectSdCard() {
  error.value = ''
  try {
    sdCard = await pickSdCard()
  } catch (e) {
    if (e.name !== 'AbortError') {
      error.value = e.message
      step.value = 'error'
    }
    return
  }
  let isSdCard
  try {
    isSdCard = await looksLikeSdCard(sdCard)
  } catch (e) {
    console.error(e)
    error.value = `Reading "${sdCard.name}": ${e.name}: ${e.message}`
    step.value = 'error'
    return
  }
  if (isSdCard) {
    await install()
  } else {
    step.value = 'confirm'
  }
}

async function install() {
  step.value = 'installing'
  progress.value = 0
  try {
    fileCount.value = await installLua(sdCard, {
      pkg: pkg.value,
      removeOld: removeOld.value,
      onProgress: (done, total) => progress.value = total ? Math.round(done * 100 / total) : 0,
    })
    step.value = 'done'
  } catch (e) {
    console.error(e)
    error.value = e.message
    step.value = 'error'
  }
}
</script>

<template>
  <VDialog v-model="open" max-width="640px" :persistent="step === 'installing'">
    <VCard :title="t('LuaInstall.Title')" :subtitle="version ? t('LuaInstall.Version', {version}) : ''">
      <VCardText v-if="step === 'intro'">
        <VRadioGroup v-model="pkg" :label="t('LuaInstall.Package')">
          <VRadio value="standard" :label="t('LuaInstall.PackageStandard')"/>
          <VRadio value="legacy" :label="t('LuaInstall.PackageLegacy')"/>
        </VRadioGroup>
        <VCheckbox v-model="removeOld" density="compact" hide-details :label="t('LuaInstall.RemoveOld')"/>

        <template v-if="supported">
          <ol class="steps">
            <li>{{ t('LuaInstall.StepConnect') }}</li>
            <li>{{ t('LuaInstall.StepSelect') }}</li>
            <li>{{ t('LuaInstall.StepAllow') }}</li>
          </ol>
        </template>
        <VAlert v-else type="info" variant="tonal" class="mt-4">
          {{ t('LuaInstall.Unsupported') }}
        </VAlert>
        <p class="mt-4 text-body-2">
          {{ t('LuaInstall.Manual') }}
          <a :href="`${LUA_FOLDER}/${PACKAGES[pkg]}`" download>{{ PACKAGES[pkg] }}</a>
        </p>
      </VCardText>

      <VCardText v-else-if="step === 'confirm'">
        <VAlert type="warning" variant="tonal">
          {{ t('LuaInstall.NotSdCard', {folder: sdCard?.name}) }}
        </VAlert>
      </VCardText>

      <VCardText v-else-if="step === 'installing'">
        <p class="mb-4">{{ t('LuaInstall.Installing') }}</p>
        <VProgressLinear :model-value="progress" color="primary" height="20" rounded>
          <strong>{{ progress }}%</strong>
        </VProgressLinear>
      </VCardText>

      <VCardText v-else-if="step === 'done'">
        <VAlert type="success" variant="tonal" class="mb-4">
          {{ t('LuaInstall.Done', {count: fileCount, folder: sdCard?.name}) }}
        </VAlert>
        <p class="mb-2"><strong>{{ t('LuaInstall.Eject') }}</strong></p>
        <p>{{ t('LuaInstall.RunScript') }}</p>
      </VCardText>

      <VCardText v-else-if="step === 'error'">
        <VAlert type="error" variant="tonal">
          {{ t('LuaInstall.Failed', {error}) }}
        </VAlert>
      </VCardText>

      <VCardActions>
        <VSpacer/>
        <template v-if="step === 'intro'">
          <VBtn @click="open = false">{{ t('LuaInstall.Cancel') }}</VBtn>
          <VBtn v-if="supported" color="primary" variant="flat" @click="selectSdCard">{{ t('LuaInstall.SelectSdCard') }}</VBtn>
        </template>
        <template v-else-if="step === 'confirm'">
          <VBtn @click="step = 'intro'">{{ t('LuaInstall.Back') }}</VBtn>
          <VBtn color="primary" variant="flat" @click="install">{{ t('LuaInstall.InstallAnyway') }}</VBtn>
        </template>
        <template v-else-if="step === 'error'">
          <VBtn @click="step = 'intro'">{{ t('LuaInstall.Back') }}</VBtn>
        </template>
        <VBtn v-else-if="step === 'done'" color="primary" variant="flat" @click="open = false">{{ t('LuaInstall.Close') }}</VBtn>
      </VCardActions>
    </VCard>
  </VDialog>
</template>

<style scoped>
.steps {
  margin-top: 16px;
  padding-inline-start: 1.5rem;
}

.steps li {
  margin-bottom: 0.5rem;
}
</style>
