import type { JarvisRepository } from '../memory/repository.js';
import type { DeviceProfile, PermissionGrantStatus } from '../memory/types.js';

export interface DeviceCapabilityCheck {
  deviceRegistered: boolean;
  hasCapability: boolean;
  missingPermissions: string[];
  reason?: string;
}

export class DeviceRegistry {
  private readonly repo: JarvisRepository;

  constructor(repo: JarvisRepository) {
    this.repo = repo;
  }

  public register(
    ownerPrincipalId: string,
    input: {
      deviceId: string;
      deviceName: string;
      platform: 'android';
      osVersion: string;
      appVersion: string;
      capabilities: string[];
      permissions: Record<string, PermissionGrantStatus>;
      installedApps?: string[];
    }
  ): DeviceProfile {
    return this.repo.upsertDevice({
      deviceId: input.deviceId,
      deviceName: input.deviceName,
      platform: input.platform,
      osVersion: input.osVersion,
      appVersion: input.appVersion,
      capabilities: Array.from(new Set(input.capabilities)),
      permissions: { ...input.permissions },
      installedApps: input.installedApps ? Array.from(new Set(input.installedApps)) : [],
      ownerPrincipalId,
    });
  }

  public updatePermissions(
    deviceId: string,
    permissions: Record<string, PermissionGrantStatus>
  ): DeviceProfile | null {
    const existing = this.repo.getDevice(deviceId);
    if (!existing) return null;
    return this.repo.upsertDevice({
      ...existing,
      permissions: { ...existing.permissions, ...permissions },
    });
  }

  public get(deviceId: string): DeviceProfile | null {
    return this.repo.getDevice(deviceId);
  }

  public list(): DeviceProfile[] {
    return this.repo.listDevices();
  }

  /**
   * Never assumes an Android permission has been granted.
   */
  public checkCapabilities(
    deviceId: string | undefined,
    requiredCapability: string,
    requiredPermissions: string[]
  ): DeviceCapabilityCheck {
    if (!deviceId) {
      return {
        deviceRegistered: false,
        hasCapability: false,
        missingPermissions: requiredPermissions,
        reason: 'No native Android device is connected for this request.',
      };
    }

    const device = this.repo.getDevice(deviceId);
    if (!device) {
      return {
        deviceRegistered: false,
        hasCapability: false,
        missingPermissions: requiredPermissions,
        reason: `Device "${deviceId}" is not registered.`,
      };
    }

    const hasCapability = device.capabilities.includes(requiredCapability);
    const missingPermissions = requiredPermissions.filter(
      (perm) => device.permissions[perm] !== 'granted'
    );

    if (!hasCapability) {
      return {
        deviceRegistered: true,
        hasCapability: false,
        missingPermissions,
        reason: `Device "${device.deviceName}" has not registered capability "${requiredCapability}".`,
      };
    }

    if (missingPermissions.length > 0) {
      return {
        deviceRegistered: true,
        hasCapability: true,
        missingPermissions,
        reason: `Missing granted Android permission(s): ${missingPermissions.join(', ')}.`,
      };
    }

    return {
      deviceRegistered: true,
      hasCapability: true,
      missingPermissions: [],
    };
  }
}
