import React, { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as LocalAuthentication from 'expo-local-authentication';
import { useTheme } from '../styles/theme';
import { Section, Field, StyledInput, PrimaryButton, BackButton } from '../components/Common';
import { Toggle } from '../components/Common';
import { LockIcon, UserIcon } from '../components/Icons';
import * as secureFaceId from '../lib/secureFaceId';

export default function SecurityScreen({
  hasPin,
  onSetPin,
  onRemovePin,
  onVerifyPin,
  faceIdEnabled,
  onSaveFaceIdEnabled,
  displayName,
  onSaveDisplayName,
  username,
  onSaveUsername,
  onBack,
  showToast,
}) {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const [name, setName] = useState(displayName || '');
  const [user, setUser] = useState(username || '');
  // null, or 'set' | 'change' | 'remove' | 'faceid-on' | 'faceid-off'. Every mode except
  // 'set' (no PIN yet) asks for the current PIN, so someone holding the
  // unlocked app can't drop or replace the lock.
  const [pinMode, setPinMode] = useState(null);
  const [currentPin, setCurrentPin] = useState('');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricLabel, setBiometricLabel] = useState('Face ID');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const hasHw = await LocalAuthentication.hasHardwareAsync();
        const enrolled = await LocalAuthentication.isEnrolledAsync();
        const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
        const label = types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION)
          ? 'Face ID'
          : types.includes(LocalAuthentication.AuthenticationType.FINGERPRINT)
            ? 'Touch ID'
            : 'Biometrics';
        if (!cancelled) {
          setBiometricAvailable(hasHw && enrolled);
          setBiometricLabel(label);
        }
      } catch (_) {
        if (!cancelled) setBiometricAvailable(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function handleToggleFaceId(nextValue) {
    if (!hasPin) {
      Alert.alert('Set a PIN first', 'Biometric unlock needs a PIN as the fallback.');
      return;
    }
    startPinChange(nextValue ? 'faceid-on' : 'faceid-off');
  }

  // Runs after the current PIN checks out: requiring the PIN stops someone
  // holding the unlocked app from adding their own face in iOS Settings and
  // then turning Face ID on here to get back in later.
  async function enableFaceId() {
    // Re-check support at the moment of the tap (in case the user changed
    // their device biometrics since the screen mounted, or our initial
    // detection raced).
    try {
      const hasHw = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (!hasHw) {
        Alert.alert(
          `${biometricLabel} unavailable`,
          'This device does not have biometric hardware.',
        );
        return;
      }
      if (!enrolled) {
        Alert.alert(
          `${biometricLabel} not set up`,
          `Add ${biometricLabel} in your device Settings, then try again.`,
        );
        return;
      }
    } catch (e) {
      Alert.alert('Could not check biometrics', e.message || 'Try again.');
      return;
    }
    // Store the unlock gate (bound to the biometrics enrolled right now) and
    // read it back with a prompt, so the device owner confirms.
    try {
      const result = await secureFaceId.enable(`Enable ${biometricLabel} for Veery`);
      if (result !== 'ok') return; // cancelled or failed: stay silent
      await onSaveFaceIdEnabled(true);
      showToast && showToast(`${biometricLabel} on`);
    } catch (e) {
      // Expo Go uses its own bundle and lacks our NSFaceIDUsageDescription,
      // so the Keychain write throws there. Dev clients and App Store builds
      // include it.
      if (/NSFaceIDUsageDescription/i.test(e?.message || '')) {
        Alert.alert(
          `${biometricLabel} needs a dev build`,
          'Expo Go cannot prompt for Face ID. This works in EAS dev clients and in App Store builds.',
        );
      } else {
        Alert.alert('Could not enable', `Something went wrong setting up ${biometricLabel}.`);
      }
    }
  }

  function saveProfile() {
    onSaveDisplayName(name);
    onSaveUsername(user);
    showToast('Profile saved');
  }

  function startPinChange(mode) {
    setPinMode(mode);
    setCurrentPin('');
    setNewPin('');
    setConfirmPin('');
  }

  function closePinPanel() {
    startPinChange(null);
  }

  // Checks the current PIN against the stored hash. Wrong guesses count
  // toward the same attempt limit as the lock screen.
  async function checkCurrentPin() {
    if (!/^\d{4}$/.test(currentPin)) {
      Alert.alert('Enter your current PIN');
      return false;
    }
    let result;
    try {
      result = await onVerifyPin(currentPin);
    } catch (_) {
      result = { ok: false, lockedOut: false, attemptsRemaining: null };
    }
    setCurrentPin('');
    if (result.ok) return true;
    if (result.lockedOut) {
      Alert.alert(
        'Too many wrong PINs',
        'Close and reopen Veery to sign in again.',
      );
    } else {
      Alert.alert(
        'Wrong PIN',
        typeof result.attemptsRemaining === 'number'
          ? `${result.attemptsRemaining} attempt${result.attemptsRemaining === 1 ? '' : 's'} left.`
          : 'Try again.',
      );
    }
    return false;
  }

  async function commitPin() {
    const needsCurrent = hasPin && pinMode !== 'set';
    const needsNew = pinMode === 'set' || pinMode === 'change';
    if (needsNew) {
      if (newPin.length !== 4 || !/^\d{4}$/.test(newPin)) {
        Alert.alert('PIN must be 4 digits');
        return;
      }
      if (newPin !== confirmPin) {
        Alert.alert('PINs don\'t match');
        return;
      }
    }
    if (needsCurrent && !(await checkCurrentPin())) return;
    try {
      if (pinMode === 'remove') {
        await onRemovePin();
        showToast('PIN removed');
      } else if (pinMode === 'faceid-off') {
        await onSaveFaceIdEnabled(false);
        showToast(`${biometricLabel} off`);
      } else if (pinMode === 'faceid-on') {
        closePinPanel();
        await enableFaceId();
        return;
      } else {
        await onSetPin(newPin);
        showToast('PIN saved');
      }
      closePinPanel();
    } catch (e) {
      Alert.alert('Could not save', e?.message || 'Try again.');
    }
  }

  return (
    <View style={{ flex: 1, backgroundColor: theme.bg }}>
      <ScrollView
        contentContainerStyle={{
          padding: 20,
          paddingTop: insets.top + 12,
          paddingBottom: 100,
        }}
      >
        <BackButton onPress={onBack} />
        <Text
          style={{
            fontSize: 22,
            color: theme.t1,
            fontWeight: '600',
            marginBottom: 4,
            fontFamily: theme.fontDisplay,
          }}
        >
          Security
        </Text>
        <Text style={{ fontSize: 13, color: theme.t5, marginBottom: 24 }}>
          Manage your account and lock screen.
        </Text>

        <Section label="Profile">
          <Field label="Display Name">
            <StyledInput value={name} onChangeText={setName} placeholder="Your name" />
          </Field>
          <Field label="Username">
            <StyledInput
              value={user}
              onChangeText={setUser}
              placeholder="Optional"
              autoCapitalize="none"
            />
          </Field>
          <PrimaryButton onPress={saveProfile} label="Save Profile" />
        </Section>

        <Section label="Lock Screen">
          {hasPin ? (
            <View
              style={{
                backgroundColor: theme.bgAc,
                borderWidth: 1,
                borderColor: theme.brdAc,
                borderRadius: 14,
                padding: 14,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                marginBottom: 12,
              }}
            >
              <LockIcon size={20} color={theme.ac} />
              <View style={{ flex: 1 }}>
                <Text style={{ color: theme.ac, fontSize: 13, fontWeight: '600' }}>
                  PIN protection enabled
                </Text>
                <Text style={{ color: theme.t4, fontSize: 11 }}>
                  Veery locks when you open it, and after 30 seconds away.
                </Text>
              </View>
            </View>
          ) : (
            <View
              style={{
                backgroundColor: theme.bg2,
                borderWidth: 1,
                borderColor: theme.brd,
                borderRadius: 14,
                padding: 14,
                marginBottom: 12,
              }}
            >
              <Text style={{ color: theme.t3, fontSize: 13 }}>
                No PIN set. Set one to lock the app.
              </Text>
            </View>
          )}

          {pinMode ? (
            <View style={{ gap: 10 }}>
              {hasPin && pinMode !== 'set' && (
                <Field label="Current PIN">
                  <StyledInput
                    value={currentPin}
                    onChangeText={(v) => setCurrentPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
                    placeholder="••••"
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={4}
                  />
                </Field>
              )}
              {(pinMode === 'set' || pinMode === 'change') && (
                <>
                  <Field label={pinMode === 'set' ? 'Set 4-digit PIN' : 'New 4-digit PIN'}>
                    <StyledInput
                      value={newPin}
                      onChangeText={(v) => setNewPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
                      placeholder="••••"
                      keyboardType="number-pad"
                      secureTextEntry
                      maxLength={4}
                    />
                  </Field>
                  <Field label="Confirm PIN">
                    <StyledInput
                      value={confirmPin}
                      onChangeText={(v) => setConfirmPin(v.replace(/[^0-9]/g, '').slice(0, 4))}
                      placeholder="••••"
                      keyboardType="number-pad"
                      secureTextEntry
                      maxLength={4}
                    />
                  </Field>
                </>
              )}
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TouchableOpacity
                  onPress={closePinPanel}
                  style={{
                    flex: 1,
                    paddingVertical: 14,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: theme.brd2,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: theme.t4, fontSize: 14, fontWeight: '600' }}>Cancel</Text>
                </TouchableOpacity>
                <View style={{ flex: 1 }}>
                  <PrimaryButton
                    onPress={commitPin}
                    label={
                      pinMode === 'remove'
                        ? 'Remove PIN'
                        : pinMode === 'faceid-off'
                          ? `Turn off ${biometricLabel}`
                          : pinMode === 'faceid-on'
                            ? `Turn on ${biometricLabel}`
                            : 'Save PIN'
                    }
                  />
                </View>
              </View>
            </View>
          ) : (
            <View style={{ gap: 8 }}>
              <PrimaryButton
                onPress={() => startPinChange(hasPin ? 'change' : 'set')}
                label={hasPin ? 'Change PIN' : 'Set PIN'}
              />
              {hasPin && (
                <TouchableOpacity
                  onPress={() => startPinChange('remove')}
                  style={{
                    paddingVertical: 12,
                    borderRadius: 14,
                    borderWidth: 1,
                    borderColor: theme.brdRed,
                    backgroundColor: theme.bgRed,
                    alignItems: 'center',
                  }}
                >
                  <Text style={{ color: theme.red, fontSize: 13, fontWeight: '600' }}>
                    Remove PIN
                  </Text>
                </TouchableOpacity>
              )}
            </View>
          )}

          {/* Face ID / Touch ID. Requires a PIN to be set (PIN is the
              fallback when biometrics fail or aren't enrolled) and the
              device must actually support biometrics.

              We make the whole row a TouchableOpacity instead of relying
              on the embedded Toggle's Pressable — gives a bigger hit
              target and avoids a flaky-touch issue we saw on iOS. */}
          <TouchableOpacity
            onPress={() => handleToggleFaceId(!faceIdEnabled)}
            activeOpacity={0.7}
            style={{
              marginTop: 16,
              padding: 14,
              backgroundColor: theme.bg2,
              borderWidth: 1,
              borderColor: theme.brd,
              borderRadius: 14,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
              opacity: hasPin && biometricAvailable ? 1 : 0.5,
            }}
          >
            <View style={{ flex: 1 }}>
              <Text style={{ color: theme.t1, fontSize: 14, fontWeight: '600' }}>
                Unlock with {biometricLabel}
              </Text>
              <Text style={{ color: theme.t5, fontSize: 11, marginTop: 2 }}>
                {!hasPin
                  ? 'Set a PIN first to enable biometric unlock.'
                  : !biometricAvailable
                    ? `${biometricLabel} is not available on this device.`
                    : `Use ${biometricLabel} instead of your PIN. PIN still works as a fallback.`}
              </Text>
            </View>
            <View pointerEvents="none">
              <Toggle value={!!faceIdEnabled} onValueChange={() => {}} />
            </View>
          </TouchableOpacity>
        </Section>
      </ScrollView>
    </View>
  );
}
