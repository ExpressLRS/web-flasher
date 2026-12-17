#!/bin/bash

mkdir -p public/assets
cd public/assets

# Remove old firmware files
rm -rf firmware backpack

# Download main ELRS firmware, for each tagged version
mkdir -p firmware
cd firmware
curl -L -o index.json https://artifactory.expresslrs.org/ExpressLRS/index.json
#LATEST_RC_TAG=$(jq -r '.tags | keys[] | select(test("-RC[0-9]+$"))' index.json | sort -V | tail -n1)
#jq --arg latest_rc "$LATEST_RC_TAG" '.tags |= with_entries(select((.key | test("-RC[0-9]+$") | not) or .key == $latest_rc))' index.json > index.filtered.json
#mv index.filtered.json index.json
# Branch builds are left out for now to keep the site under the GitHub Pages 1GB limit
# for HASH in `cat index.json | jq '.tags,.branches | values[]' | sed 's/\"//g' | sort -ru` ; do
jq '.branches = {}' index.json > index.tags.json && mv index.tags.json index.json
for HASH in `cat index.json | jq '.tags | values[]' | sed 's/\"//g' | sort -ru` ; do
    curl -L -o firmware.zip "https://artifactory.expresslrs.org/ExpressLRS/$HASH/firmware.zip"
    mkdir $HASH
    cd $HASH
    unzip -q ../firmware.zip
    mv firmware/* .
    rm -rf firmware
    cd ..
    rm firmware.zip
done

# Download the published hardware targets into the `firmware` directory
mkdir hardware
cd hardware
curl -L -o hardware.zip https://artifactory.expresslrs.org/ExpressLRS/hardware.zip
unzip -q hardware.zip
rm hardware.zip

# Download backpack firmware, for each tagged version
cd ../..
mkdir -p backpack
cd backpack
curl -L -o index.json https://artifactory.expresslrs.org/Backpack/index.json
# Branch builds are left out for now to keep the site under the GitHub Pages 1GB limit
# for HASH in `cat index.json | jq '.tags,.branches | values[]' | sed 's/"//g' | sort -ru` ; do
MASTER=`jq -r '.branches.master' index.json`
jq '.branches = {}' index.json > index.tags.json && mv index.tags.json index.json
for HASH in `cat index.json | jq '.tags | values[]' | sed 's/"//g' | sort -ru` ; do
    curl -L -o firmware.zip "https://artifactory.expresslrs.org/Backpack/$HASH/firmware.zip"
    mkdir $HASH
    cd $HASH
    unzip -q ../firmware.zip
    mv firmware/* .
    rm -rf firmware
    cd ..
    rm firmware.zip
done

# The backpack hardware list comes from master; fetch it without keeping the master build
# MASTER=`grep '"master"' index.json | sed 's/.*: "\([^"]*\)".*/\1/'`
# cp -r $MASTER/hardware .
curl -L -o firmware.zip "https://artifactory.expresslrs.org/Backpack/$MASTER/firmware.zip"
unzip -q firmware.zip 'firmware/hardware/*'
mv firmware/hardware .
rm -rf firmware firmware.zip

# Download the latest ExpressLRS Lua scripts release
cd ..
rm -rf lua
mkdir -p lua
cd lua
LUA_TAG=`curl -sL -o /dev/null -w "%{url_effective}" https://github.com/ExpressLRS/Lua/releases/latest | sed "s|.*/||"`
curl -L -o expresslrs-lua.zip "https://github.com/ExpressLRS/Lua/releases/download/$LUA_TAG/expresslrs-lua-$LUA_TAG.zip"
curl -L -o expresslrs-lua-legacy.zip "https://github.com/ExpressLRS/Lua/releases/download/$LUA_TAG/expresslrs-lua-legacy.zip"
echo "{\"version\": \"$LUA_TAG\"}" > index.json
