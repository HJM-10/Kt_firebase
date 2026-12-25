import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:smart_sports_hub/screens/session_editor.dart';

void main() {
  test('month includes the final available day in a shorter month', () {
    expect(monthThrough(DateTime(2028, 1, 31)), DateTime(2028, 2, 29));
    expect(monthThrough(DateTime(2027, 12, 21)), DateTime(2028, 1, 20));
  });

  const venue = {
    'id': 3,
    'name': 'Field',
    'sport': {'name': 'Football'}
  };
  testWidgets('football duration and recurring weekday preview',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
        home: SessionEditor(
            venue: venue, date: DateTime.now().add(const Duration(days: 2)))));
    await tester.tap(find.text('90 min'));
    await tester.pumpAndSettle();
    expect(find.textContaining('6:30'), findsOneWidget);
    await tester.tap(find.text('Once'));
    await tester.pumpAndSettle();
    await tester.tap(find.text('One week').last);
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.text('Sun'));
    await tester.tap(find.text('Sun'));
    await tester.pumpAndSettle();
    expect(find.textContaining('6 sessions through'), findsOneWidget);
  });

  testWidgets('customer can request a custom time but cannot publish',
      (tester) async {
    await tester.pumpWidget(MaterialApp(
        home: SessionEditor(
            customer: true,
            venue: venue,
            date: DateTime.now().add(const Duration(days: 2)))));
    expect(find.text('Custom'), findsOneWidget);
    expect(find.text('Send request'), findsOneWidget);
    expect(find.text('Repeat'), findsNothing);
  });
}
