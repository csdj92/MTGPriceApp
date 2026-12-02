import RNFS from 'react-native-fs';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { errorCodes, isErrorWithCode, pick, types } from '@react-native-documents/picker';
import { collectionCacheService } from './CollectionCacheService';
import {
    Backup,
    BackupSummary,
    createBackup,
    parseBackup,
    restoreBackup,
    summarizeBackup,
} from './BackupService';

const today = () => new Date().toISOString().slice(0, 10);

const writeBackupFile = async (dir: string, name: string, backup: Backup): Promise<string> => {
    await RNFS.mkdir(dir);
    const path = `${dir}/${name}`;
    await RNFS.writeFile(path, JSON.stringify(backup), 'utf8');
    return path;
};

/** Writes a backup file and opens the share sheet (Drive, Files, email, ...). */
export const shareBackup = async (): Promise<BackupSummary> => {
    const backup = await createBackup();
    const path = await writeBackupFile(`${RNFS.CachesDirectoryPath}/backups`, `lorcana-backup-${today()}.json`, backup);
    await NativeModules.AndroidShareModule.shareFile(path, 'application/json', 'Lorcana Collector backup');
    return summarizeBackup(backup);
};

/** Lets the user choose a backup file. Returns null if they cancel; throws BackupError for a bad file. */
export const pickBackup = async (): Promise<Backup | null> => {
    let uri: string;
    let name: string;
    try {
        // Any type: cloud storage often labels .json files as generic binary.
        const [file] = await pick({ type: [types.allFiles], allowMultiSelection: false, mode: 'import' });
        if (!file?.uri) {
            return null;
        }
        uri = file.uri;
        name = file.name ?? 'backup.json';
    } catch (error) {
        if (isErrorWithCode(error) && error.code === errorCodes.OPERATION_CANCELED) {
            return null;
        }
        throw error;
    }
    let path = uri;
    if (uri.startsWith('content://')) {
        path = `${RNFS.CachesDirectoryPath}/restore-${Date.now()}-${name.replace(/[^\w.-]/g, '_')}`;
        await RNFS.copyFile(uri, path);
    }
    return parseBackup(await RNFS.readFile(path, 'utf8'));
};

const notifyDataChanged = () => {
    collectionCacheService.clearCache();
    DeviceEventEmitter.emit('collectionsUpdated', { type: 'restore', timestamp: new Date().toISOString() });
};

/**
 * Restores a backup after saving the current data, and returns a function that
 * puts the current data back (offered as "Undo"). The saved copy also stays in
 * the app's files.
 */
export const restoreWithUndo = async (backup: Backup): Promise<() => Promise<void>> => {
    const current = await createBackup();
    await writeBackupFile(`${RNFS.DocumentDirectoryPath}/backups`, `before-restore-${Date.now()}.json`, current);
    await restoreBackup(backup);
    notifyDataChanged();
    return async () => {
        await restoreBackup(current);
        notifyDataChanged();
    };
};
