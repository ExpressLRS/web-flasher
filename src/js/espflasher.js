import {TransportEx} from './serialex.js'
import {CustomReset, ESPLoader} from 'esptool-js'
import {sleep} from 'esptool-js/lib/util.js'
import {Passthrough} from './passthrough.js'
import CryptoJS from 'crypto-js'
import {MismatchError, WrongMCU} from "./error.js";

// Address of UartDev.baud_rate in ROM RAM, for the chips whose stub (esp-flasher-stub 1.5) resets the baud rate.
// ESP32: UartDev in esp32.rom.ld. ESP32-S3: esptool's UARTDEV_BUF_NO, less that field's offset (24) in UartDevice.
// The ESP32-C3 stub does the same from esp-flasher-stub 2.2.
const ROM_UART_BAUD_RATE = {
    'ESP32': 0x3ffe019c,
    'ESP32-S3': 0x3fcef134
}
const ROM_DEFAULT_BAUD_RATE = 115200

export class ESPFlasher {
    constructor(device, type, method, config, options, firmwareUrl, term) {
        this.device = device
        this.type = type
        this.method = method
        this.config = config
        this.options = options
        this.firmwareUrl = firmwareUrl
        this.term = term
        this.mainFirmware = type === 'TX' || type === 'RX'
    }

    // The ROM auto-bauds to our rate and the stub should carry on at that rate. The stub in esptool-js 0.7+ instead
    // sets the UART to the ROM's stored baud rate, which stays at 115200 whatever the ROM auto-bauded to.
    // Store the real rate before the stub starts. Remove this once esptool-js has a stub with the fix from
    // https://github.com/espressif/esp-flasher-stub/pull/135
    _keepStubBaudrate = (loader) => {
        const runStub = loader.runStub.bind(loader)
        loader.runStub = async () => {
            const address = ROM_UART_BAUD_RATE[loader.chip.CHIP_NAME]
            const baudrate = loader.romBaudrate
            if (address && baudrate !== ROM_DEFAULT_BAUD_RATE && !loader.syncStubDetected && !loader.secureDownloadMode) {
                const stored = (await loader.readReg(address)) >>> 0
                // It is already our rate when retrying without a chip reset
                if (stored !== ROM_DEFAULT_BAUD_RATE && stored !== baudrate) {
                    const message = `Cannot set the stub baud rate: expected ${ROM_DEFAULT_BAUD_RATE} at 0x${address.toString(16)} on ${loader.chip.CHIP_NAME}, found 0x${stored.toString(16)}`
                    this.term.writeln(message)
                    throw new Error(message)
                }
                await loader.writeReg(address, baudrate)
            }
            return runStub()
        }
    }

    connect = async () => {
        let mode = 'default_reset'
        let baudrate = 460800
        let initbaud
        if (this.method === 'betaflight') {
            baudrate = 420000
            mode = 'no_reset'
        } else if (this.method === 'etx') {
            if (this.mainFirmware) {
                baudrate = 230400
            }
            mode = 'no_reset'
        } else if (this.method === 'passthru') {
            baudrate = 230400
            mode = 'no_reset'
        } else if (this.method === 'uart' && this.config.platform.startsWith('esp32')) {
            initbaud = 115200
        }
        if (this.config.baud) {
            baudrate = this.config.baud
            initbaud = this.config.baud
        }

        const transport = new TransportEx(this.device, false)
        const terminal = {
            clean: () => {
            },
            writeLine: (data) => this.term.writeln(data),
            write: (data) => this.term.write(data)
        }
        this.esploader = new ESPLoader({
            transport,
            baudrate,
            terminal,
            romBaudrate: initbaud === undefined ? baudrate : initbaud
        })
        // esptool-js 0.6.0 regression: constructor currently ignores options.romBaudrate
        this.esploader.romBaudrate = initbaud === undefined ? baudrate : initbaud
        this.esploader.baudrate = baudrate
        this.esploader.ESP_RAM_BLOCK = 0x0800 // we override otherwise flashing on BF will fail
        this._keepStubBaudrate(this.esploader)

        let hasError
        const passthrough = new Passthrough(transport, this.term, this.config.firmware, baudrate)
        try {
            if (this.method === 'uart') {
                if (this.type === 'RX' && !this.config.platform.startsWith('esp32')) {
                    await transport.connect(baudrate)
                    const ret = await this.esploader._connectAttempt(mode = 'no_reset', new CustomReset(transport, 'W0'))

                    if (ret !== 'success') {
                        await transport.disconnect()
                        await transport.connect(420000)
                        await passthrough.reset_to_bootloader()
                    }
                } else {
                    await transport.connect(115200)
                }
            } else if (this.method === 'betaflight') {
                await transport.connect(baudrate)
                await passthrough.betaflight()
                await passthrough.reset_to_bootloader()
            } else if (this.method === 'etx') {
                await transport.connect(baudrate)
                if (this.mainFirmware) {
                    await passthrough.edgeTX()
                } else {
                    await passthrough.edgeTXBP()
                }
            } else if (this.method === 'passthru') {
                await transport.connect(baudrate)
                await transport.setDTR(false)
                await sleep(100)
                await transport.setRTS(false)
                await sleep(5000)
                await transport.setDTR(true)
                await sleep(200)
                await transport.setDTR(false)
                await sleep(100)
            }
        } catch(e) {
            if (!(e instanceof MismatchError)) {
                throw e
            }
            hasError = e
        }

        await transport.disconnect()

        const chip = await this.esploader.main(mode)
        if ((this.esploader.chip.CHIP_NAME === 'ESP8266' && this.config.platform !== 'esp8285') ||
            (this.esploader.chip.CHIP_NAME === 'ESP32-C3' && this.config.platform !== 'esp32-c3') ||
            (this.esploader.chip.CHIP_NAME === 'ESP32-S3' && this.config.platform !== 'esp32-s3') ||
            (this.esploader.chip.CHIP_NAME === 'ESP32' && this.config.platform !== 'esp32')) {
            throw new WrongMCU(`Wrong target selected, this device uses '${chip}' and the firmware is for '${this.config.platform}'`)
        }
        console.log(`Settings done for ${chip}`)

        if (hasError) {
            throw hasError
        }
        return this.esploader.chip.CHIP_NAME
    }

    flash = async (files, erase, progress) => {
        const loader = this.esploader
        if (this.method === 'etx' || this.method === 'betaflight') {
            loader.FLASH_WRITE_SIZE = 0x0800
        }

        const fileArray = files.map(v => ({data: v.data, address: v.address}))
        loader.IS_STUB = true
        return loader.writeFlash({
            fileArray,
            flashSize: 'keep',
            flashMode: 'keep',
            flashFreq: 'keep',
            eraseAll: erase,
            compress: true,
            reportProgress: progress,
            calculateMD5Hash: (image) => {
                const latin1String = Array.from(image, (byte) => String.fromCharCode(byte)).join("");
                return CryptoJS.MD5(CryptoJS.enc.Latin1.parse(latin1String)).toString();
            }
        })
            .then(_ => {
                progress(fileArray.length - 1, 100, 100)
                if (this.config.platform.startsWith('esp32')) {
                    return loader.after('hard_reset').catch(() => {
                    })
                } else {
                    return loader.after('soft_reset').catch(() => {
                    })
                }
            })
    }

    close = async () => {
        await this.esploader.transport.disconnect()
    }
}
