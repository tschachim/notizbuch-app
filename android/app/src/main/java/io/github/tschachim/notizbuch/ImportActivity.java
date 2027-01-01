package io.github.tschachim.notizbuch;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;

import java.util.concurrent.atomic.AtomicReference;
import java.util.regex.Pattern;

/**
 * Umzug aus der alten App (DECISIONS #143): nimmt
 * notizbuch-umzug://v1#{nutzlast} entgegen und reicht sie nur im Speicher
 * an MainActivity weiter. Die Nutzlast enthält Zugangsdaten: nie in ein
 * weitergereichtes Intent (es bliebe als Basis-Intent der Aufgabe sichtbar),
 * nie in Log, Diagnose oder Ausnahme-Meldung.
 */
public final class ImportActivity extends Activity {

    /** Wartende Nutzlast; MainActivity entfernt sie nach der Übergabe an die Seite. */
    static final AtomicReference<String> PENDING = new AtomicReference<>();

    // Zeichensatz und Länge laut Vertrag. Der Zeichensatz ist zugleich die
    // Voraussetzung dafür, dass MainActivity den Wert in ein Skript setzen darf.
    private static final Pattern PAYLOAD = Pattern.compile("[A-Za-z0-9_-]{1,50000}");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri uri = getIntent().getData();
        if (uri != null && "notizbuch-umzug".equals(uri.getScheme()) && "v1".equals(uri.getHost())) {
            String payload = uri.getEncodedFragment();
            if (payload != null && PAYLOAD.matcher(payload).matches()) PENDING.set(payload);
        }
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        finish(); // Theme.NoDisplay verlangt finish() noch in onCreate
    }
}
